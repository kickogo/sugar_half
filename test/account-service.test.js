'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createFakeCloud, requireWithCloud } = require('./support/fakeCloud');

function setup(initial = {}, openid = 'user-a', resolveCloudFileIds = fileIds => fileIds) {
  const cloud = createFakeCloud(initial, { openid });
  cloud.getTempFileURL = async ({ fileList }) => ({
    fileList: fileList.map(fileID => resolveCloudFileIds(fileList).includes(fileID)
      ? { fileID, status: 0, tempFileURL: 'https://example.test/avatar.png' }
      : { fileID, status: -1, errMsg: 'file not found' })
  });
  const service = requireWithCloud(path.join(__dirname, '../cloudfunctions/accountService/index.js'), cloud);
  return { cloud, service };
}

test('getProfile returns safe public defaults without creating a user', async () => {
  const { cloud, service } = setup({ users: [] });
  const result = await service.main({ action: 'getProfile', _openid: 'forged' });
  assert.deepEqual(result, {
    success: true,
    data: { profile: { nickName: '微信用户', avatarUrl: '', memberStatus: 'NONE', scores: 0 } }
  });
  assert.equal(cloud._database.dump('users').length, 0);
});

test('profile projection excludes protected fields and update only changes whitelisted values', async () => {
  const { cloud, service } = setup({ users: [{
    _id: 'user-doc', _openid: 'user-a', nickName: '旧昵称', avatarUrl: '', memberStatus: 'ACTIVE',
    scores: 88, role: 'admin', phone: '13800138000', isVIP: true, createdAt: 1, updatedAt: 1
  }] });
  const read = await service.main({ action: 'getProfile' });
  assert.deepEqual(Object.keys(read.data.profile).sort(), ['avatarUrl', 'memberStatus', 'nickName', 'scores']);
  const updated = await service.main({
    action: 'updateProfile', nickName: '  新昵称  ', avatarUrl: 'cloud://env/avatar/new.png'
  });
  assert.equal(updated.data.profile.nickName, '新昵称');
  const stored = cloud._database.dump('users')[0];
  assert.equal(stored.scores, 88);
  assert.equal(stored.role, 'admin');
  assert.equal(stored.phone, '13800138000');
});

test('profile update rejects protected fields, invalid nickname and non-cloud avatar', async () => {
  const { service } = setup({ users: [] });
  for (const event of [
    { action: 'updateProfile', nickName: '用户', scores: 999 },
    { action: 'updateProfile', nickName: '用户', _openid: 'forged' },
    { action: 'updateProfile', nickName: '   ' },
    { action: 'updateProfile', nickName: '用户', avatarUrl: 'https://example.com/a.png' }
  ]) {
    const result = await service.main(event);
    assert.equal(result.success, false);
    assert.ok(['FORBIDDEN_FIELD', 'INVALID_ARGUMENT'].includes(result.code));
  }
});

test('profile update rejects a syntactically valid avatar that is not accessible in the current environment', async () => {
  const { service } = setup({ users: [] }, 'user-a', () => []);
  const result = await service.main({
    action: 'updateProfile', nickName: '用户', avatarUrl: 'cloud://other-env/avatar.png'
  });
  assert.equal(result.success, false);
  assert.equal(result.code, 'INVALID_ARGUMENT');
});

test('requestDeactivation is owner-scoped and idempotent across repeated and concurrent calls', async () => {
  const { cloud, service } = setup({ account_deactivation_requests: [] });
  const [first, second] = await Promise.all([
    service.main({ action: 'requestDeactivation' }),
    service.main({ action: 'requestDeactivation' })
  ]);
  const repeated = await service.main({ action: 'requestDeactivation' });
  assert.equal(first.data.deactivation.status, 'PENDING');
  assert.equal(second.data.deactivation.status, 'PENDING');
  assert.deepEqual(repeated.data.deactivation, cloud._database.dump('account_deactivation_requests').map(row => ({
    status: row.status, requestedAt: row.requestedAt, updatedAt: row.updatedAt
  }))[0]);
  const documents = cloud._database.dump('account_deactivation_requests');
  assert.equal(documents.length, 1);
  assert.equal(documents[0]._openid, 'user-a');
});

test('getDeactivation returns null before a request and never exposes owner identity', async () => {
  const { service } = setup({ account_deactivation_requests: [] });
  assert.deepEqual(await service.main({ action: 'getDeactivation' }), {
    success: true, data: { deactivation: null }
  });
  const created = await service.main({ action: 'requestDeactivation' });
  assert.equal('_openid' in created.data.deactivation, false);
  assert.equal('_id' in created.data.deactivation, false);
});
