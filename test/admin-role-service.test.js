'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createFakeCloud } = require('./support/fakeCloud');
const { createService } = require('../cloudfunctions/adminRoleService/service');

function setup(openid = 'admin-a') {
  const cloud = createFakeCloud({ roles: [{ _id: 'role-a', _openid: 'admin-a', role: 'super_admin', displayName: '店主', source: 'bootstrap', version: 1, createdAt: 1, updatedAt: 1 }], admin_invites: [], audit_events: [] });
  const options = { db: cloud._database, getOpenId: () => openid, now: () => 1000, randomBytes: size => Buffer.alloc(size, 1) };
  return { cloud, options, handle: createService(options) };
}
test('only administrators can create an invite and plaintext is returned once', async () => {
  const forbidden = setup('visitor'); assert.equal((await forbidden.handle({ action: 'createInvite', displayName: '运营' })).code, 'FORBIDDEN');
  const { cloud, handle } = setup(); const result = await handle({ action: 'createInvite', displayName: '运营' });
  assert.match(result.data.code, /^[A-Z2-9]{20}$/); const stored = cloud._database.dump('admin_invites')[0];
  assert.equal(stored.displayName, '运营'); assert.equal('code' in stored, false); assert.equal(stored.expiresAt, 1000 + 86400000);
});
test('regular administrators cannot manage administrator invitations', async () => {
  const regular = setup('regular-admin');
  await regular.cloud._database.collection('roles').doc('role-b').set({ data: { _openid: 'regular-admin', role: 'admin', displayName: 'regular', source: 'invite', version: 1, createdAt: 1, updatedAt: 1 } });
  assert.equal((await regular.handle({ action: 'createInvite', displayName: 'regular' })).code, 'FORBIDDEN');
});
test('invite redemption trusts runtime openid and consumes the invite atomically', async () => {
  const seeded = setup(); const created = await seeded.handle({ action: 'createInvite', displayName: '新管理员' });
  const redeem = createService({ ...seeded.options, getOpenId: () => 'new-admin' });
  assert.equal((await redeem({ action: 'redeemInvite', code: created.data.code, openid: 'forged' })).code, 'FORBIDDEN_FIELD');
  const result = await redeem({ action: 'redeemInvite', code: created.data.code });
  assert.equal(result.data.role, 'admin'); assert.equal(seeded.cloud._database.dump('roles').find(row => row._openid === 'new-admin').role, 'admin');
  assert.equal((await redeem({ action: 'redeemInvite', code: created.data.code })).code, 'INVITE_ALREADY_USED');
});
test('administrator revocation blocks self-removal and demotes another admin with a reason audit', async () => {
  const { cloud, handle } = setup(); await cloud._database.collection('roles').doc('role-b').set({ data: { _openid: 'admin-b', role: 'admin', displayName: '店员', source: 'invite', version: 1, createdAt: 2, updatedAt: 2 } });
  assert.equal((await handle({ action: 'revokeAdmin', adminId: 'role-a', reason: '测试', expectedVersion: 1 })).code, 'CANNOT_REVOKE_SELF');
  assert.equal((await handle({ action: 'revokeAdmin', adminId: 'role-b', reason: '离职交接完成', expectedVersion: 1 })).success, true);
  assert.equal(cloud._database.dump('roles').find(row => row._id === 'role-b').role, 'customer');
  assert.equal(cloud._database.dump('audit_events').find(row => row.action === 'ADMIN_REVOKE').reason, '离职交接完成');
});
test('administrator revocation requires a matching target version and leaves stale state untouched', async () => {
  const { cloud, handle } = setup();
  await cloud._database.collection('roles').doc('role-b').set({ data: { _openid: 'admin-b', role: 'admin', displayName: '店员', source: 'invite', version: 2, createdAt: 2, updatedAt: 2 } });
  assert.equal((await handle({ action: 'revokeAdmin', adminId: 'role-b', reason: '离职', expectedVersion: 1 })).code, 'ADMIN_STATE_CONFLICT');
  assert.equal((await handle({ action: 'revokeAdmin', adminId: 'role-b', reason: '离职' })).code, 'INVALID_ARGUMENT');
  assert.equal(cloud._database.dump('roles').find(row => row._id === 'role-b').role, 'admin');
  assert.equal(cloud._database.dump('audit_events').some(row => row.action === 'ADMIN_REVOKE'), false);
});
