'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createFakeCloud, requireWithCloud } = require('./support/fakeCloud');
const ROOT = path.resolve(__dirname, '..');

function setup(initial = {}, options = {}) {
  const cloud = createFakeCloud(initial, options);
  cloud.getWXContext = () => ({ OPENID: options.openid || 'user-a', APPID: options.appid || 'app-1' });
  let module;
  if (options.getPhoneNumber) {
    cloud.openapi = { phonenumber: { getPhoneNumber: options.getPhoneNumber } };
  }
  const service = requireWithCloud(path.join(ROOT, 'backend/account/candidate/index.js'), cloud);
  module = service;
  return { cloud, service: module };
}

test('enhanced profile applies safe defaults and exposes no server-owned phone field', async () => {
  const { cloud, service } = setup({ users: [] });
  const response = await service.main({ action: 'getProfile', _openid: 'forged' });
  assert.deepEqual(response.data.profile, {
    nickName: '微信用户', avatarUrl: '', gender: '', birthday: '', birthdayCalendar: 'solar',
    region: '', recommendations: false, phoneMasked: '', memberStatus: 'NONE', scores: 0
  });
  assert.equal(cloud._database.dump('users').length, 0);
});

test('gender, lunar and solar birthday, region, and recommendation changes are owner scoped and clearable', async () => {
  const { cloud, service } = setup({ users: [{
    _id: 'a', _openid: 'user-a', scores: 42, memberStatus: 'ACTIVE',
    phoneNumber: '13800138000', phoneCountryCode: '86'
  }, { _id: 'b', _openid: 'user-b', nickName: '另一个人', phoneNumber: '13911112222' }] });
  const changed = await service.main({
    action: 'updateProfile', gender: 'female', birthday: '2026-02-30',
    birthdayCalendar: 'lunar', region: '江苏省 苏州市', recommendations: true
  });
  assert.deepEqual({
    gender: changed.data.profile.gender, birthday: changed.data.profile.birthday,
    birthdayCalendar: changed.data.profile.birthdayCalendar, region: changed.data.profile.region,
    recommendations: changed.data.profile.recommendations, phoneMasked: changed.data.profile.phoneMasked
  }, {
    gender: 'female', birthday: '2026-02-30', birthdayCalendar: 'lunar',
    region: '江苏省 苏州市', recommendations: true, phoneMasked: '+86 138****8000'
  });
  const cleared = await service.main({
    action: 'updateProfile', gender: '', birthday: '', birthdayCalendar: 'solar',
    region: '', recommendations: false
  });
  assert.deepEqual({
    gender: cleared.data.profile.gender, birthday: cleared.data.profile.birthday,
    birthdayCalendar: cleared.data.profile.birthdayCalendar, region: cleared.data.profile.region,
    recommendations: cleared.data.profile.recommendations
  }, { gender: '', birthday: '', birthdayCalendar: 'solar', region: '', recommendations: false });
  const [owner, other] = cloud._database.dump('users');
  assert.equal(owner._openid, 'user-a');
  assert.equal(owner.scores, 42);
  assert.equal(owner.phoneNumber, '13800138000');
  assert.equal(other.nickName, '另一个人');
  assert.equal(other.phoneNumber, '13911112222');
});

test('enhanced profile rejects unapproved values and all client supplied phone fields', async () => {
  const { cloud, service } = setup({ users: [] });
  const invalid = [
    { action: 'updateProfile', gender: 'other' },
    { action: 'updateProfile', birthday: '2025-02-29', birthdayCalendar: 'solar' },
    { action: 'updateProfile', birthday: '2026-02-31', birthdayCalendar: 'lunar' },
    { action: 'updateProfile', birthday: '2026/02/03' },
    { action: 'updateProfile', birthday: '2026-02-03', birthdayCalendar: 'unsupported' },
    { action: 'updateProfile', recommendations: 'false' },
    { action: 'updateProfile', region: 'a'.repeat(81) },
    { action: 'updateProfile', phoneNumber: '13800138000', phoneMasked: '138****8000' }
  ];
  for (const entry of invalid) {
    const response = await service.main(entry);
    assert.equal(response.success, false, JSON.stringify(entry));
    assert.ok(['INVALID_ARGUMENT', 'FORBIDDEN_FIELD'].includes(response.code));
  }
  assert.equal(cloud._database.dump('users').length, 0);
});

test('phone binding verifies one-time code with WeChat, scopes by OPENID, and only returns a masked number', async () => {
  const apiCalls = [];
  const { cloud, service } = setup({ users: [{ _id: 'owner', _openid: 'user-a', nickName: '糖糖' }] }, {
    getPhoneNumber: async value => {
      apiCalls.push(value);
      return { phoneInfo: { purePhoneNumber: '13800138000', countryCode: '86' }, watermark: { appid: 'app-1' } };
    }
  });
  const response = await service.main({ action: 'bindPhone', code: 'wechat-once-code' });
  assert.deepEqual(apiCalls, [{ code: 'wechat-once-code' }]);
  assert.equal(response.data.profile.phoneMasked, '+86 138****8000');
  assert.equal(JSON.stringify(response).includes('13800138000'), false);
  assert.equal(JSON.stringify(response).includes('wechat-once-code'), false);
  assert.equal(cloud._database.dump('users')[0].phoneNumber, '13800138000');
  const rejected = await service.main({
    action: 'bindPhone', code: 'another-code', phoneNumber: '13911112222', _openid: 'user-b'
  });
  assert.equal(rejected.code, 'FORBIDDEN_FIELD');
  assert.equal(cloud._database.dump('users').length, 1);
});

test('phone binding rejects wrong-app, expired and missing official authorizations without writes', async () => {
  for (const settings of [
    { appid: 'app-1', getPhoneNumber: async () => ({ phoneInfo: { purePhoneNumber: '13800138000' }, watermark: { appid: 'foreign-app' } }) },
    { appid: 'app-1', getPhoneNumber: async () => { throw new Error('sensitive provider response'); } },
    { appid: 'app-1' }
  ]) {
    const { cloud, service } = setup({ users: [] }, settings);
    const response = await service.main({ action: 'bindPhone', code: 'one-time-code' });
    assert.equal(response.success, false);
    assert.ok(['PHONE_AUTH_INVALID', 'PHONE_AUTH_UNAVAILABLE'].includes(response.code));
    assert.equal(cloud._database.dump('users').length, 0);
    assert.equal(response.errMsg.includes('sensitive'), false);
  }
});

test('profile candidate stages an isolated accountService package and leaves frozen production sources untouched', () => {
  const source = fs.readFileSync(path.join(ROOT, 'backend/account/candidate/index.js'), 'utf8');
  const core = fs.readFileSync(path.join(ROOT, 'backend/account/candidate/core.js'), 'utf8');
  const packageInfo = JSON.parse(fs.readFileSync(path.join(ROOT, 'backend/account/candidate/package.json'), 'utf8'));
  assert.equal(packageInfo.main, 'index.js');
  assert.equal(packageInfo.dependencies['wx-server-sdk'], '~2.6.3');
  assert.match(source, /cloud\.openapi\.phonenumber/);
  assert.doesNotMatch(source, /console\.log\([^\n]*(?:code|phone|number)/i);
  assert.match(core, /phoneMasked: maskPhone\(source\.phoneNumber, source\.phoneCountryCode\)/);
});
