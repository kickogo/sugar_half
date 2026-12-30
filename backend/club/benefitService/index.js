'use strict';

const cloud = require('./mini-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const command = db.command;
const core = require('./core');
const club = require('./club');
const ops = require('./ops');
const { hash, safeErrorCode, log } = require('./observability');

const fail = (code, errMsg) => ({ success: false, code, errMsg });
const userHash = hash;

async function currentUser(openid, source = db) {
  const result = await source.collection('users').where({ _openid: openid }).limit(1).get();
  return result.data && result.data[0];
}

async function isAdmin(openid, source = db) {
  const result = await source.collection('roles').where({ _openid: openid }).limit(2).get();
  const rows = result.data || [];
  return rows.length === 1 && ['admin', 'super_admin'].includes(rows[0].role);
}

async function listStore(event = {}) {
  const size = core.pageSize(event.pageSize);
  if (size === null) return fail('INVALID_QUERY', 'pageSize 参数无效');
  const cursor = core.decodeCursor(event.cursor);
  if (event.cursor != null && event.cursor !== '' && cursor === null) return fail('INVALID_CURSOR', '分页位置已失效，请重新加载');
  // 关停会员功能时不得通过旧兑换入口访问预置的新目录。
  const filters = [{ status: 1 }, command.or([{ _id: command.lt('club_') }, { _id: command.gt('club_\uffff') }])];
  if (cursor) filters.push({ _id: command.gt(cursor) });
  const criteria = command.and(filters);
  const result = await db.collection('scores_store').where(criteria).orderBy('_id', 'asc').limit(size + 1).get();
  const rows = (result.data || []).map(core.normalizeItem).filter(Boolean);
  const items = rows.slice(0, size);
  return { items, nextCursor: rows.length > size && items.length ? core.encodeCursor(items[items.length - 1]) : null, hasMore: rows.length > size };
}

async function redeem(openid, event) {
  const scoreItemId = typeof event.scoreItemId === 'string' ? event.scoreItemId : '';
  const requestId = core.makeRequestId(event.requestId);
  if (!scoreItemId || !requestId) return fail('INVALID_ARGUMENT', '商品和幂等请求编号无效');
  if (scoreItemId.startsWith('club_')) return fail('ITEM_UNAVAILABLE', '权益商品不可兑换');
  const existing = await db.collection('benefit_redemptions').where({ _openid: openid, requestId }).limit(1).get();
  if (existing.data && existing.data[0]) return { success: true, data: existing.data[0].result, idempotent: true };
  const tx = await db.startTransaction();
  try {
    const itemResult = await tx.collection('scores_store').doc(scoreItemId).get();
    const item = core.normalizeItem(itemResult.data);
    if (!item || item.status !== 1) { await tx.rollback(); return fail('ITEM_UNAVAILABLE', '权益商品不可兑换'); }
    if (item.stock <= 0) { await tx.rollback(); return fail('OUT_OF_STOCK', '库存不足'); }
    const user = await currentUser(openid, tx);
    if (!user) { await tx.rollback(); return fail('USER_NOT_FOUND', '用户不存在'); }
    const balance = Number.isInteger(user.scores) && user.scores >= 0 ? user.scores : 0;
    if (balance < item.requiredScores) { await tx.rollback(); return fail('INSUFFICIENT_SCORES', '积分不足'); }
    const now = Date.now();
    const expiresAt = Number.isFinite(item.expireTime) && item.expireTime > now ? item.expireTime : now + 30 * 86400000;
    const code = club.makeBenefitCode();
    const result = { benefitCode: code, title: item.title, remainingScores: balance - item.requiredScores, status: core.BENEFIT_STATUS.ACTIVE, expiresAt };
    await tx.collection('users').doc(user._id).update({ data: { scores: command.inc(-item.requiredScores), updatedAt: now } });
    await tx.collection('scores_store').doc(scoreItemId).update({ data: { stock: command.inc(-1), redeemCount: command.inc(1), updatedAt: now } });
    await tx.collection('scores_log').add({ data: { _openid: openid, type: 'redeem', title: item.title, scoreItemId, scoresChange: -item.requiredScores, currentScores: result.remainingScores, requestId, createdAt: now } });
    await tx.collection('benefits').add({ data: { benefitCode: code, _openid: openid, scoreItemId, itemSnapshot: item, status: result.status, expiresAt, createdAt: now } });
    await tx.collection('benefit_redemptions').add({ data: { _openid: openid, requestId, result, createdAt: now } });
    await tx.commit();
    return { success: true, data: result };
  } catch (error) { await tx.rollback(); log('error', 'benefitService', 'redeem', { userHash: userHash(openid), requestIdHash: hash(requestId), errorCode: safeErrorCode(error, 'TRANSACTION_FAILED') }); return fail('REDEEM_FAILED', '兑换失败，请稍后重试'); }
}

async function listBenefits(openid, event = {}) {
  const size = core.pageSize(event.pageSize);
  if (size === null) return fail('INVALID_QUERY', 'pageSize 参数无效');
  const cursor = core.decodeBenefitCursor(event.cursor);
  if (event.cursor != null && event.cursor !== '' && cursor === null) return fail('INVALID_CURSOR', '分页位置已失效，请重新加载');
  const owner = { _openid: openid };
  const filters = [owner];
  if (cursor) filters.push(command.or([
    { createdAt: command.lt(cursor.createdAt) },
    command.and([{ createdAt: cursor.createdAt }, { _id: command.lt(cursor.id) }])
  ]));
  const criteria = filters.length === 1 ? owner : command.and(filters);
  const result = await db.collection('benefits').where(criteria)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc').limit(size + 1).get();
  const now = Date.now();
  const rows = result.data || [];
  const items = rows.slice(0, size).map(item => club.publicBenefit(item, now));
  return { items, nextCursor: rows.length > size && items.length ? core.encodeBenefitCursor(rows[size - 1]) : null, hasMore: rows.length > size };
}

async function redeemBenefit(openid, event) {
  const code = typeof event.benefitCode === 'string' ? event.benefitCode.trim() : '';
  if (!code || code.length > 64) return fail('INVALID_ARGUMENT', '权益码无效');
  const tx = await db.startTransaction();
  try {
    if (!await isAdmin(openid, tx)) { await tx.rollback(); return fail('FORBIDDEN', '无核销权限'); }
    const found = await tx.collection('benefits').where({ benefitCode: code }).limit(2).get();
    const benefit = found.data?.length === 1 && found.data[0];
    if (!benefit) { await tx.rollback(); return fail('BENEFIT_NOT_FOUND', '权益不存在'); }
    const now = Date.now();
    const status = core.effectiveStatus(benefit, now);
    if (status !== core.BENEFIT_STATUS.ACTIVE) { await tx.rollback(); return fail('BENEFIT_UNAVAILABLE', '权益不可核销'); }
    const updated = await tx.collection('benefits').where({ _id: benefit._id, status: core.BENEFIT_STATUS.ACTIVE, expiresAt: command.gt(now) }).update({ data: { status: core.BENEFIT_STATUS.USED, redeemedAt: now, redeemedBy: userHash(openid), updatedAt: now } });
    if (!updated || !updated.stats || updated.stats.updated !== 1) {
      await tx.rollback();
      return fail('BENEFIT_UNAVAILABLE', '权益不可核销');
    }
    await tx.commit();
    return { success: true, data: { benefitCode: code, status: core.BENEFIT_STATUS.USED } };
  } catch (error) { await tx.rollback(); log('error', 'benefitService', 'redeemBenefit', { userHash: userHash(openid), errorCode: safeErrorCode(error, 'TRANSACTION_FAILED') }); return fail('REDEEM_FAILED', '核销失败'); }
}

async function adjust(openid, event) {
  if (!await isAdmin(openid)) return fail('FORBIDDEN', '无管理员权限');
  const target = typeof event.targetOpenid === 'string' ? event.targetOpenid : '';
  const delta = event.delta;
  if (!target || !core.validateAdjustment(delta, event.reason)) return fail('INVALID_ARGUMENT', '调整参数无效');
  const tx = await db.startTransaction();
  try {
    const targetUser = await currentUser(target, tx);
    if (!targetUser) { await tx.rollback(); return fail('USER_NOT_FOUND', '目标用户不存在'); }
    const before = Number.isInteger(targetUser.scores) && targetUser.scores >= 0 ? targetUser.scores : 0;
    if (before + delta < 0) { await tx.rollback(); return fail('INSUFFICIENT_SCORES', '扣减后积分不能为负'); }
    const now = Date.now();
    await tx.collection('users').doc(targetUser._id).update({ data: { scores: before + delta, updatedAt: now } });
    await tx.collection('scores_log').add({ data: { _openid: target, type: delta > 0 ? 'add' : 'deduct', scoresChange: delta, currentScores: before + delta, source: 'admin', reason: event.reason.trim(), operatorHash: userHash(openid), createdAt: now } });
    await tx.commit();
    return { success: true, data: { targetOpenid: target, remainingScores: before + delta } };
  } catch (error) { await tx.rollback(); log('error', 'benefitService', 'adjust', { userHash: userHash(openid), errorCode: safeErrorCode(error, 'TRANSACTION_FAILED') }); return fail('ADJUST_FAILED', '积分调整失败'); }
}

exports.main = async event => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return fail('UNAUTHENTICATED', '请先登录');
  try {
    if (typeof event?.action === 'string' && event.action.startsWith('ops.')) {
      return await ops.handle(db, openid, event);
    }
    const enabled = process.env.MP_CLUB_ENABLED === 'true';
    if (typeof event?.action === 'string' && (event.action.startsWith('club.') ||
        (enabled && ['listStore', 'redeem'].includes(event.action)))) {
      return await club.handle(db, openid, event, isAdmin);
    }
    if (enabled && event?.action === 'redeemBenefit' && process.env.FEATURE_STAFF_ENABLED !== 'true') {
      return fail('FORBIDDEN','工作台未启用');
    }
    if (enabled && event?.action === 'adjust') return fail('ADJUST_DISABLED', '会员积分暂不支持手动调整');
    if (event?.cursor != null && (typeof event.cursor !== 'string' || event.cursor.length > 512)) {
      return fail('INVALID_CURSOR', '分页位置已失效，请重新加载');
    }
    switch (event && event.action) {
      case 'listStore': {
        const data = await listStore(event || {});
        return data && data.success === false ? data : { success: true, data };
      }
      case 'listBenefits': {
        const data = await listBenefits(openid, event || {});
        return data && data.success === false ? data : { success: true, data };
      }
      case 'redeem': return await redeem(openid, event);
      case 'redeemBenefit': return await redeemBenefit(openid, event);
      case 'adjust': return await adjust(openid, event);
      default: return fail('FORBIDDEN_ACTION', '不支持的积分权益操作');
    }
  } catch (error) { log('error', 'benefitService', 'main', { userHash: userHash(openid), errorCode: safeErrorCode(error) }); return fail('INTERNAL_ERROR', '服务暂时不可用'); }
};
exports._test = { redeem, listStore, listBenefits, core };

exports.main = cloud.protect(exports.main);
