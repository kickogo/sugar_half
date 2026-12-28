'use strict';

const crypto = require('crypto');
const core = require('./core');
const ok = data => ({ success: true, data });
const fail = (code, errMsg) => ({ success: false, code, errMsg });
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const RUNTIME_FIELDS = new Set(['userInfo', 'tcbContext']);
const IDENTITY_FIELDS = new Set(['openid', '_openid', 'OPENID', 'role', 'isAdmin', 'actor']);

function validateEvent(event) {
  const allowedByAction = { getPublic: ['action'], getAdmin: ['action'], update: ['action', 'expectedVersion', 'config'] };
  const allowed = allowedByAction[event.action];
  if (!allowed) throw core.businessError('INVALID_ACTION', '不支持的操作');
  const unknown = Object.keys(event).filter(key => !allowed.includes(key) && !RUNTIME_FIELDS.has(key));
  if (unknown.some(key => IDENTITY_FIELDS.has(key))) throw core.businessError('FORBIDDEN_FIELD', '身份只能来自可信云环境');
  if (unknown.length) throw core.businessError('INVALID_ARGUMENT', '请求包含不可写字段');
}

function createService({ db, getOpenId, now = () => Date.now() }) {
  async function actor(source = db) {
    const openid = getOpenId();
    if (!openid) throw core.businessError('UNAUTHORIZED', '无法识别当前用户');
    const result = await source.collection('roles').where({ _openid: openid }).limit(2).get();
    if (result.data.length !== 1 || !['admin', 'super_admin'].includes(result.data[0].role)) throw core.businessError('FORBIDDEN', '仅管理员可执行此操作');
    return openid;
  }
  async function read(source = db) {
    try { return (await source.collection('store_configs').doc('primary').get()).data || null; }
    catch (error) { if (error && error.message === 'Document not found') return null; throw error; }
  }
  async function audit(source, openid, timestamp, version) {
    const id = `store_${hash(`${openid}:${timestamp}:${version}`).slice(0, 40)}`;
    await source.collection('audit_events').doc(id).set({ data: { actorHash: hash(openid), action: 'STORE_CONFIG_UPDATE', resourceType: 'store_config', resourceId: 'primary', resultCode: 'SUCCESS', createdAt: timestamp } });
  }
  async function transaction(work) {
    const tx = await db.startTransaction();
    try { const result = await work(tx); await tx.commit(); return result; } catch (error) { await tx.rollback(); throw error; }
  }
  async function getPublic() { return { config: core.publicConfig(await read()) }; }
  async function getAdmin() { await actor(); return { config: core.publicConfig(await read()) }; }
  async function update(event) {
    if (!Number.isSafeInteger(event.expectedVersion) || event.expectedVersion < 0) throw core.businessError('INVALID_ARGUMENT', '配置版本无效');
    const input = core.normalize(event.config || {});
    return transaction(async tx => {
      const openid = await actor(tx);
      const existing = await read(tx);
      const currentVersion = existing && Number.isSafeInteger(existing.version) ? existing.version : 0;
      if (currentVersion !== event.expectedVersion) throw core.businessError('STORE_CONFIG_CONFLICT', '门店配置已被其他管理员更新，请刷新后重试');
      const timestamp = now(); const version = currentVersion + 1;
      const document = { ...input, version, createdAt: existing ? existing.createdAt : timestamp,
        createdByHash: existing ? (existing.createdByHash || (existing.createdBy ? hash(existing.createdBy) : hash(openid))) : hash(openid),
        updatedAt: timestamp, updatedByHash: hash(openid) };
      await tx.collection('store_configs').doc('primary').set({ data: document });
      await audit(tx, openid, timestamp, version);
      return { config: core.publicConfig({ _id: 'primary', ...document }) };
    });
  }
  const handlers = { getPublic, getAdmin, update };
  return async function handle(event = {}) {
    try { validateEvent(event); return ok(await handlers[event.action](event)); }
    catch (error) { return fail(error.code || 'INTERNAL_ERROR', error.code ? error.message : '门店配置服务暂时不可用'); }
  };
}

module.exports = { createService };
