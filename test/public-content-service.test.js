'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createFakeCloud, requireWithCloud } = require('./support/fakeCloud');
const { createService } = require('../cloudfunctions/publicContentService/service');

function setup(openid = 'admin-a', options = {}) {
  const cloud = createFakeCloud({
    roles: [{ _id: 'role-admin', _openid: 'admin-a', role: 'admin' }],
    store_configs: options.storeConfigs || [],
    public_config: [{ _id: 'config', published: true, version: 2, content: { customerServicePhone: '13800138000', businessHours: '每日 09:00-21:00' } }],
    notices: [
      { _id: 'old', title: '旧须知', version: 'v1', sections: [{ title: '', paragraphs: ['旧内容'] }], status: 'PUBLISHED', publishedAt: 10, createdAt: 1, updatedAt: 10 },
      { _id: 'draft', title: '新须知', version: 'v2', sections: [{ title: '下单前', paragraphs: ['请确认日期'] }], status: 'DRAFT', createdAt: 11, updatedAt: 11 }
    ],
    licenses: [{ _id: 'license', subjectName: '甜讯食品店', licenseName: '食品经营许可证', imageFileId: 'cloud://env/licenses/a.jpg', status: 'DRAFT', createdAt: 1, updatedAt: 1 }],
    audit_events: []
  }, options.cloudOptions || {});
  return { cloud, handle: createService({
    db: cloud._database,
    getOpenId: () => openid,
    now: () => 100,
    resolveCloudFileIds: options.resolveCloudFileIds || (async fileIds => fileIds)
  }) };
}

test('public queries return only published projections and valid overview fields', async () => {
  const { handle } = setup('visitor');
  const overview = await handle({ action: 'getPublicOverview' });
  assert.deepEqual(overview, { success: true, data: { customerServicePhone: '13800138000', businessHours: '每日 09:00-21:00' } });
  const notices = await handle({ action: 'getPublishedNotice' });
  assert.equal(notices.data.notice.noticeId, 'old');
  assert.equal('createdBy' in notices.data.notice, false);
  const licenses = await handle({ action: 'getPublishedLicenses' });
  assert.deepEqual(licenses.data.licenses, []);
});

test('public overview uses the authoritative store phone and business hours when configured', async () => {
  const { handle } = setup('visitor', { storeConfigs: [{
    _id: 'primary', phone: '0512-12345678', businessHours: { open: '10:00', close: '20:30' }
  }] });
  const overview = await handle({ action: 'getPublicOverview' });
  assert.deepEqual(overview.data, { customerServicePhone: '0512-12345678', businessHours: '10:00-20:30' });
});

test('forged client role cannot invoke administrator actions', async () => {
  const { handle } = setup('visitor');
  const result = await handle({ action: 'publishNotice', noticeId: 'draft', role: 'admin', isAdmin: true });
  assert.equal(result.success, false);
  assert.equal(result.code, 'FORBIDDEN');
});

test('publishing notice archives previous version atomically and writes sanitized audit', async () => {
  const { cloud, handle } = setup();
  const result = await handle({ action: 'publishNotice', noticeId: 'draft' });
  assert.deepEqual(result, { success: true, data: { noticeId: 'draft' } });
  const notices = cloud._database.dump('notices');
  assert.equal(notices.find(item => item._id === 'old').status, 'ARCHIVED');
  assert.equal(notices.find(item => item._id === 'draft').status, 'PUBLISHED');
  const audit = cloud._database.dump('audit_events');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, 'NOTICE_PUBLISH');
  assert.equal('actor' in audit[0], false);
  assert.match(audit[0].actorHash, /^[a-f0-9]{64}$/);
});

test('an audit write failure rolls back the publication and archive together', async () => {
  const { cloud, handle } = setup('admin-a', {
    cloudOptions: { failOn: ({ operation }) => operation === 'set' }
  });
  const result = await handle({ action: 'publishNotice', noticeId: 'draft' });
  assert.equal(result.code, 'INTERNAL_ERROR');
  const notices = cloud._database.dump('notices');
  assert.equal(notices.find(item => item._id === 'old').status, 'PUBLISHED');
  assert.equal(notices.find(item => item._id === 'draft').status, 'DRAFT');
  assert.equal(cloud._database.dump('audit_events').length, 0);
});

test('license publishing rejects non-cloud resources and supports publish transition', async () => {
  const invalid = setup();
  const rejected = await invalid.handle({ action: 'saveLicenseDraft', subjectName: '主体', licenseName: '证照', imageFileId: 'https://example.com/a.jpg' });
  assert.equal(rejected.code, 'INVALID_ARGUMENT');
  const valid = setup();
  const published = await valid.handle({ action: 'publishLicense', licenseId: 'license' });
  assert.equal(published.success, true);
  assert.equal(valid.cloud._database.dump('licenses')[0].status, 'PUBLISHED');
});

test('license writes reject missing cloud resources and public lists omit inaccessible or malformed rows', async () => {
  const { cloud, handle } = setup('admin-a', {
    resolveCloudFileIds: async fileIds => fileIds.filter(fileId => fileId.includes('/allowed/'))
  });
  const missing = await handle({
    action: 'saveLicenseDraft', subjectName: '经营主体', licenseName: '食品经营许可证',
    imageFileId: 'cloud://env/licenses/missing.jpg'
  });
  assert.equal(missing.code, 'INVALID_ARGUMENT');
  assert.equal(cloud._database.dump('licenses').length, 1);

  for (const row of [
    { _id: 'allowed', subjectName: '经营主体', licenseName: '许可证', imageFileId: 'cloud://env/allowed/a.jpg', status: 'PUBLISHED', publishedAt: 3 },
    { _id: 'missing', subjectName: '经营主体', licenseName: '许可证', imageFileId: 'cloud://env/licenses/missing.jpg', status: 'PUBLISHED', publishedAt: 2 },
    { _id: 'malformed', subjectName: '', licenseName: '许可证', imageFileId: 'cloud://env/allowed/b.jpg', status: 'PUBLISHED', publishedAt: 1 }
  ]) await cloud._database.collection('licenses').add({ data: row });
  const result = await handle({ action: 'getPublishedLicenses' });
  assert.deepEqual(result.data.licenses.map(item => item.licenseId), ['allowed']);
});

test('deployed adapter validates cloud resources through temporary URL resolution', async () => {
  const cloud = createFakeCloud({
    licenses: [
      { _id: 'allowed', subjectName: '经营主体', licenseName: '许可证', imageFileId: 'cloud://env/allowed/a.jpg', status: 'PUBLISHED', publishedAt: 2 },
      { _id: 'missing', subjectName: '经营主体', licenseName: '许可证', imageFileId: 'cloud://env/missing/a.jpg', status: 'PUBLISHED', publishedAt: 1 }
    ]
  });
  cloud.getTempFileURL = async ({ fileList }) => ({
    fileList: fileList.map(fileID => fileID.includes('/allowed/')
      ? { fileID, status: 0, tempFileURL: 'https://example.test/temporary.jpg' }
      : { fileID, status: -1, errMsg: 'file not found' })
  });
  const deployed = requireWithCloud(path.join(__dirname, '../cloudfunctions/publicContentService/index.js'), cloud);
  const result = await deployed.main({ action: 'getPublishedLicenses' });
  assert.deepEqual(result.data.licenses.map(item => item.licenseId), ['allowed']);
});
