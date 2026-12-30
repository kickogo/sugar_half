'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { ENV_ID } = require('../miniprogram/services/cloud');

const profile = { nickName: '小甜', avatarUrl: 'cloud://env/old.jpg', memberStatus: 'ACTIVE', scores: 120 };

function createPage(name, services = {}, runtime = {}) {
  const filename = path.join(__dirname, '../miniprogram/pages', name, name + '.js');
  const account = { getProfile: async () => ({ ...profile }), getDeactivation: async () => null, ...services };
  const dialogs = [];
  const toasts = [];
  const timers = new Set();
  const wx = {
    showToast: ({ title }) => toasts.push(title),
    showModal: options => dialogs.push(options),
    getSetting: options => options.success({ authSetting: {} }),
    ...runtime
  };
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    wx,
    setTimeout(callback) { timers.add(callback); return callback; },
    clearTimeout(callback) { timers.delete(callback); },
    require(request) {
      if (request === '../../services/storage') return require('../miniprogram/services/storage');
      if (request === '../../services/account') return account;
      if (request === '../../services/club') return {summary: services.summary || (async () => ({ enabled:false }))};
      if (request === '../../utils/tiers') return require('../miniprogram/utils/tiers');
      if (request === '../../constants/storage-keys') return require('../miniprogram/constants/storage-keys');
      if (request === '../../utils/shop-contact') return require('../miniprogram/utils/shop-contact');
      throw new Error('Unexpected dependency ' + request);
    },
    Page(definition) { page = definition; }
  }, { filename });
  page.setData = update => {
    for (const [key, value] of Object.entries(update)) {
      if (key === 'profile.nickName') page.data.profile.nickName = value;
      else page.data[key] = value;
    }
  };
  return { page, dialogs, toasts, timers, account };
}

test('昵称长度按去除首尾空格后的字符数计算，重试后忽略旧结果', async () => {
  const replies = [];
  const { page, toasts } = createPage('profile', {
    getProfile: () => new Promise(resolve => replies.push(resolve))
  });
  const first = page.onLoad();
  const second = page.onRetry();
  replies[1]({ ...profile });
  await second;
  replies[0]({ ...profile, nickName: '旧昵称' });
  await first;
  assert.equal(page.data.initial, '小');
  assert.equal(page.data.memberStatusText, '会员');
  page.onNickNameInput({ detail: { value: ' 🍰甜 ' } });
  assert.equal(page.data.initial, '🍰');
  assert.equal(page.data.nickNameLength, 2);
  for (const value of ['  ', '甜'.repeat(25), '甜\n甜']) {
    page.onNickNameInput({ detail: { value } });
    await page.onSubmit();
    assert.match(toasts.at(-1), /昵称/);
    assert.equal(page.data.submitting, false);
  }
});

test('撤销新头像后保留原图，忽略过期图片错误，损坏的原图不随昵称提交', async () => {
  const updates = [];
  const { page, timers } = createPage('profile', {
    updateProfile: async update => { updates.push({ ...update }); return { ...profile, ...update }; }
  });
  await page.onLoad();
  const fail = url => page.onAvatarError({ currentTarget: { dataset: { url } } });
  const choose = avatarUrl => page.onChooseAvatar({ detail: { avatarUrl } });
  choose('tmp/new.jpg');
  fail(profile.avatarUrl);
  assert.equal(page.data.avatarPreview, 'tmp/new.jpg');
  page.onResetAvatar();
  assert.equal(page.data.avatarPreview, profile.avatarUrl);
  fail(profile.avatarUrl);
  choose('tmp/unreadable.jpg');
  fail('tmp/unreadable.jpg');
  assert.equal(page.data.avatarPreview, '');
  assert.equal(page.data.pendingAvatarPath, '');
  page.onNickNameInput({ detail: { value: ' 柠檬 ' } });
  await page.onSubmit();
  await page.onSubmit();
  assert.deepEqual(updates, [{
    nickName: '柠檬', gender: '', birthday: '', birthdayCalendar: 'solar', region: '', recommendations: false
  }]);
  assert.equal(timers.size, 1);
  page.onUnload();
  assert.equal(timers.size, 0);
});

test('头像上传失败可重试，上传期间拒绝重复提交和更改，离开后停止保存', async () => {
  const uploads = [];
  const updates = [];
  const { page } = createPage('profile', {
    updateProfile: async update => { updates.push({ ...update }); return { ...profile, ...update }; }
  }, { cloud: { uploadFile: options => uploads.push(options) } });
  await page.onLoad();
  page.onChooseAvatar({ detail: { avatarUrl: 'tmp/new.jpg' } });
  const first = page.onSubmit();
  page.onSubmit();
  page.onNickNameInput({ detail: { value: '新昵称' } });
  page.onChooseAvatar({ detail: { avatarUrl: 'tmp/other.jpg' } });
  page.onResetAvatar();
  assert.equal(uploads.length, 1);
  assert.equal(page.data.profile.nickName, profile.nickName);
  uploads[0].fail();
  await first;
  assert.equal(page.data.submitting, false);
  assert.equal(page.data.pendingAvatarPath, 'tmp/new.jpg');
  const retry = page.onSubmit();
  page.onUnload();
  uploads[1].success({ fileID: 'cloud://' + ENV_ID + '.' + uploads[1].cloudPath });
  await retry;
  assert.deepEqual(updates, []);
});

test('保存新头像只提交上传后的云文件地址，返回失败仍能继续编辑', async () => {
  const updates = [];
  let fileID;
  const { page, timers } = createPage('profile', {
    updateProfile: async update => { updates.push({ ...update }); return { ...profile, ...update }; }
  }, {
    cloud: { uploadFile({ cloudPath, success }) {
      fileID = 'cloud://' + ENV_ID + '.' + cloudPath;
      success({ fileID });
    } },
    navigateBack: ({ fail }) => fail()
  });
  await page.onLoad();
  page.onChooseAvatar({ detail: { avatarUrl: 'tmp/new.jpg' } });
  await page.onSubmit();
  assert.deepEqual(updates, [{
    nickName: profile.nickName, gender: '', birthday: '', birthdayCalendar: 'solar',
    region: '', recommendations: false, avatarUrl: fileID
  }]);
  assert.equal(page.data.pendingAvatarPath, '');
  assert.equal(page.data.avatarPreview, fileID);
  for (const callback of timers) callback();
  assert.equal(page.data.submitting, false);
  page.onChooseAvatar({ detail: { avatarUrl: 'tmp/next.jpg' } });
  page.onResetAvatar();
  assert.equal(page.data.avatarPreview, fileID);
});

test('微信授权与注销状态分别展示，已有任何状态的申请都不会重复发起', async () => {
  const { page, dialogs, account } = createPage('account-settings', {}, {
    getSetting: options => options.success({ authSetting: { 'scope.camera': false, 'scope.userInfo': true } })
  });
  await page.onLoad();
  assert.equal(page.data.authorizationItems[0].label, '摄像头');
  assert.equal(page.data.authorizationItems[0].authorized, false);
  assert.equal(page.data.authorizationItems[1].label, '用户信息');
  assert.equal(page.data.authorizationItems[1].authorized, true);
  for (const [status, text] of Object.entries({
    PENDING: '待审核', PROCESSING: '处理中', COMPLETED: '已完成', REJECTED: '未通过'
  })) {
    account.getDeactivation = async () => ({ status });
    await page.loadDeactivation();
    assert.equal(page.data.deactivationStatusText, text);
    assert.equal(page.data.deactivationPending, ['PENDING', 'PROCESSING'].includes(status));
    page.onRequestDeactivation();
  }
  assert.equal(dialogs.length, 0);
});

test('查询失败和过期确认框均不可触发注销，提交结果不明会重新查询', async () => {
  let submitted = 0;
  const { page, dialogs, account } = createPage('account-settings', {
    getDeactivation: async () => { throw new Error('请求超时'); },
    requestDeactivation: async () => { submitted += 1; throw new Error('请求超时'); }
  });
  const loading = page.onLoad();
  page.onRequestDeactivation();
  await loading;
  assert.equal(page.data.deactivationState, 'error');
  page.onRequestDeactivation();
  assert.equal(dialogs.length, 0);
  account.getDeactivation = async () => submitted ? { status: 'PENDING' } : null;
  await page.loadDeactivation();
  page.onRequestDeactivation();
  page.onRequestDeactivation();
  assert.equal(dialogs.length, 1);
  await page.loadDeactivation();
  page.onRequestDeactivation();
  dialogs[0].success({ confirm: true });
  dialogs[1].success({ confirm: false });
  assert.equal(submitted, 0);
  page.onRequestDeactivation();
  const attempt = dialogs[2].success({ confirm: true });
  dialogs[2].success({ confirm: true });
  await attempt;
  assert.equal(submitted, 1);
  assert.equal(page.data.deactivationStatusText, '待审核');
  assert.equal(page.data.submittingDeactivation, false);
});

test('清理本地设置仅处理本小程序的点单方式，连续点击只清理一次', async () => {
  const keys = [];
  const { page } = createPage('account-settings', {}, {
    removeStorage({ key, success }) { keys.push(key); success(); }
  });
  await page.onLoad();
  const clearing = page.onClearStorage();
  page.onClearStorage();
  await clearing;
  assert.deepEqual(keys, ['orderMode']);
  assert.equal(page.data.clearingStorage, false);
});

test('个人资料按会员服务显示等级和可用积分，忽略重试前的旧结果', async () => {
  const pending = [];
  const { page } = createPage('profile', {
    summary: () => new Promise(resolve => pending.push(resolve))
  });
  await page.onLoad();
  await page.onRetry();
  pending[1]({ enabled:true, level:2, growth:32, scores:95, balanceCents:0 });
  await Promise.resolve();
  pending[0]({ enabled:false });
  await Promise.resolve();
  assert.equal(page.data.member.tier.name,'相知');
  assert.equal(page.data.member.scores,95);
  assert.equal(page.data.profile.scores,120);
  assert.equal(page.canEdit(),true);
});
