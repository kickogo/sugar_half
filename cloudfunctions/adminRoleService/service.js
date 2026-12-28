'use strict';

const crypto = require('crypto');
const core = require('./core');
const ok = data => ({ success: true, data });
const fail = (code, errMsg) => ({ success: false, code, errMsg });
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const RUNTIME_FIELDS = new Set(['userInfo', 'tcbContext']);
const IDENTITY_FIELDS = new Set(['openid', '_openid', 'OPENID', 'role', 'isAdmin', 'actor']);

function validateEvent(event) {
  const allowedByAction = {
    listAdmins: ['action'], listInvites: ['action'], createInvite: ['action', 'displayName'],
    revokeInvite: ['action', 'inviteId', 'expectedVersion'], redeemInvite: ['action', 'code'],
    revokeAdmin: ['action', 'adminId', 'reason', 'expectedVersion']
  };
  const allowed = allowedByAction[event.action];
  if (!allowed) throw core.error('INVALID_ACTION', '不支持的操作');
  const unknown = Object.keys(event).filter(key => !allowed.includes(key) && !RUNTIME_FIELDS.has(key));
  if (unknown.some(key => IDENTITY_FIELDS.has(key))) throw core.error('FORBIDDEN_FIELD', '身份只能来自可信云环境');
  if (unknown.length) throw core.error('INVALID_ARGUMENT', '请求包含不可写字段');
}

function createService({ db, getOpenId, now = () => Date.now(), randomBytes = size => crypto.randomBytes(size) }) {
  async function currentOpenid() {
    const openid = getOpenId();
    if (!openid) throw core.error('UNAUTHORIZED', '请先登录微信');
    return openid;
  }
  async function staffRole(source = db) {
    const openid = await currentOpenid();
    const result = await source.collection('roles').where({ _openid: openid }).limit(2).get();
    if (result.data.length !== 1 || !['admin', 'super_admin'].includes(result.data[0].role)) throw core.error('FORBIDDEN', '仅管理员可执行此操作');
    return { openid, role: result.data[0] };
  }
  async function superAdmin(source = db) {
    const actor = await staffRole(source);
    if (actor.role.role !== 'super_admin') throw core.error('FORBIDDEN', '仅超级管理员可执行此操作');
    return actor;
  }
  async function transaction(work) {
    const tx = await db.startTransaction();
    try { const value = await work(tx); await tx.commit(); return value; } catch (error) { await tx.rollback(); throw error; }
  }
  async function audit(source, openid, action, resourceType, resourceId, timestamp, reason = '') {
    const id = `admin_${hash(`${openid}:${action}:${resourceId}:${timestamp}`).slice(0, 40)}`;
    await source.collection('audit_events').doc(id).set({ data: { actorHash: hash(openid), action, resourceType, resourceId,
      resultCode: 'SUCCESS', ...(reason ? { reason } : {}), createdAt: timestamp } });
  }
  async function listAdmins() {
    const actor = await superAdmin();
    const result = await db.collection('roles').where({}).limit(100).get();
    return { admins: result.data.filter(role => ['admin', 'super_admin'].includes(role.role)).map(role => ({ id: role._id, displayName: core.roleName(role), role: role.role, isCurrent: role._openid === actor.openid,
      createdAt: role.createdAt || null, updatedAt: role.updatedAt || null,
      version: Number.isSafeInteger(role.version) ? role.version : 0 })) };
  }
  async function listInvites() {
    await superAdmin(); const timestamp = now();
    const result = await db.collection('admin_invites').orderBy('createdAt', 'desc').limit(100).get();
    return { invites: result.data.map(invite => ({ id: invite._id, displayName: invite.displayName,
      status: invite.status === 'active' && invite.expiresAt <= timestamp ? 'expired' : invite.status,
      codeHint: invite.codeHint, expiresAt: invite.expiresAt, createdAt: invite.createdAt, version: invite.version })) };
  }
  async function createInvite(event) {
    const actor = await superAdmin(); const displayName = core.text(event.displayName, '管理员名称', 40); const timestamp = now();
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = randomBytes(20); let code = '';
    for (let i = 0; i < 20; i += 1) code += alphabet[bytes[i] % alphabet.length];
    const id = `invite_${hash(`${code}:${timestamp}`).slice(0, 24)}`;
    const invite = { codeHash: hash(code), codeHint: code.slice(-4), displayName, status: 'active', expiresAt: timestamp + 24 * 60 * 60 * 1000,
      version: 1, createdByHash: hash(actor.openid), createdAt: timestamp, updatedAt: timestamp };
    await transaction(async tx => { await tx.collection('admin_invites').doc(id).set({ data: invite }); await audit(tx, actor.openid, 'ADMIN_INVITE_CREATE', 'admin_invite', id, timestamp); });
    return { invite: { id, displayName, status: 'active', codeHint: invite.codeHint, expiresAt: invite.expiresAt, createdAt: timestamp, version: 1 }, code };
  }
  async function revokeInvite(event) {
    const inviteId = core.text(event.inviteId, '邀请ID', 64); const expectedVersion = event.expectedVersion;
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw core.error('INVALID_ARGUMENT', '邀请版本无效');
    return transaction(async tx => {
      const actor = await superAdmin(tx); let invite;
      try { invite = (await tx.collection('admin_invites').doc(inviteId).get()).data; } catch (_) { throw core.error('NOT_FOUND', '邀请不存在'); }
      if (invite.status !== 'active' || invite.expiresAt <= now() || invite.version !== expectedVersion) throw core.error('INVITE_STATE_CONFLICT', '邀请状态已变化，请刷新后重试');
      const timestamp = now();
      await tx.collection('admin_invites').doc(inviteId).update({ data: { status: 'revoked', version: invite.version + 1,
        revokedByHash: hash(actor.openid), revokedAt: timestamp, updatedAt: timestamp } });
      await audit(tx, actor.openid, 'ADMIN_INVITE_REVOKE', 'admin_invite', inviteId, timestamp);
      return { inviteId };
    });
  }
  async function redeemInvite(event) {
    const openid = await currentOpenid(); const code = core.inviteCode(event.code); const codeHash = hash(code);
    return transaction(async tx => {
      const result = await tx.collection('admin_invites').where({ codeHash }).limit(2).get(); const invite = result.data[0];
      if (!invite) throw core.error('INVALID_INVITE', '邀请码无效');
      if (invite.status !== 'active') throw core.error('INVITE_ALREADY_USED', '邀请已使用或已撤销');
      const timestamp = now();
      if (invite.expiresAt <= timestamp) throw core.error('INVITE_EXPIRED', '邀请已过期');
      const roles = await tx.collection('roles').where({ _openid: openid }).limit(2).get();
      if (roles.data.length > 1) throw core.error('ROLE_STATE_CONFLICT', '账号权限数据异常，请联系管理员');
      const existing = roles.data[0];
      if (existing && ['admin', 'super_admin'].includes(existing.role)) throw core.error('ALREADY_ADMIN', '当前账号已是管理员');
      const roleId = existing ? existing._id : `role_${hash(openid).slice(0, 24)}`;
      const roleData = { _openid: openid, role: 'admin', displayName: invite.displayName, source: 'admin_invite',
        version: (existing && existing.version || 0) + 1, createdAt: existing ? existing.createdAt : timestamp, updatedAt: timestamp };
      await tx.collection('roles').doc(roleId).set({ data: roleData });
      await tx.collection('admin_invites').doc(invite._id).update({ data: { status: 'redeemed', version: invite.version + 1,
        redeemedByHash: hash(openid), redeemedAt: timestamp, updatedAt: timestamp } });
      await audit(tx, openid, 'ADMIN_INVITE_REDEEM', 'admin_invite', invite._id, timestamp);
      return { role: 'admin', displayName: invite.displayName };
    });
  }
  async function revokeAdmin(event) {
    const adminId = core.text(event.adminId, '管理员ID', 64); const reason = core.text(event.reason, '撤销原因', 120);
    const expectedVersion = event.expectedVersion;
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw core.error('INVALID_ARGUMENT', '管理员版本无效');
    return transaction(async tx => {
      const actor = await superAdmin(tx); let target;
      try { target = (await tx.collection('roles').doc(adminId).get()).data; } catch (_) { throw core.error('NOT_FOUND', '管理员不存在'); }
      if (target._openid === actor.openid) throw core.error('CANNOT_REVOKE_SELF', '不能撤销自己的管理员权限');
      if (target.role !== 'admin') throw core.error('ADMIN_STATE_CONFLICT', '该账号已不是管理员');
      const targetVersion = Number.isSafeInteger(target.version) ? target.version : 0;
      if (targetVersion !== expectedVersion) throw core.error('ADMIN_STATE_CONFLICT', '管理员状态已变化，请刷新后重试');
      const timestamp = now();
      await tx.collection('roles').doc(adminId).update({ data: { role: 'customer', source: 'admin_revoked', version: targetVersion + 1, updatedAt: timestamp } });
      await audit(tx, actor.openid, 'ADMIN_REVOKE', 'role', adminId, timestamp, reason);
      return { adminId };
    });
  }
  const handlers = { listAdmins, listInvites, createInvite, revokeInvite, redeemInvite, revokeAdmin };
  return async function handle(event = {}) {
    try { validateEvent(event); return ok(await handlers[event.action](event)); }
    catch (error) { return fail(error.code || 'INTERNAL_ERROR', error.code ? error.message : '管理员服务暂时不可用'); }
  };
}

module.exports = { createService };
