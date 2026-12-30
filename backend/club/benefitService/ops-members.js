'use strict';

const { createHash } = require('node:crypto');
const { getMember, projectMember, changePoints } = require('./club-common');
const { natural, fail } = require('./club-pricing');
const { encodeCursor, decodeCursor } = require('./core');

const PAGE_SIZE = 20;
const validId = id => typeof id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(id);
const active = member => ['ACTIVE','NONE'].includes(member.memberStatus);
function conflict() {
  fail('OPS_CONFLICT','会员资料已变化，请刷新后重试');
}

function publicLabel(value, fallback, openid) {
  if (typeof value !== 'string' || !value.trim() || value.includes(openid)) return fallback;
  return value.trim();
}

function view(member) {
  const { _id:id, _openid, memberStatus, level, growth, scores, balanceCents } = member;
  if (!validId(id) || typeof _openid !== 'string' || !_openid || id === _openid ||
      !['ACTIVE','NONE','SUSPENDED','EXPIRED'].includes(memberStatus)) {
    fail('OPS_DATA_INVALID', '会员资料异常，请先核对账户');
  }
  const nickName = publicLabel(member.nickName, '微信用户', _openid);
  // 调分与停用使用同一版本。顾客消费、过期结转或退款使未提交表单失效。
  const version = createHash('sha256').update(JSON.stringify([
    id, _openid, nickName, memberStatus, growth, scores, balanceCents, member.scoreDebt,
    member.updatedAt, natural(member.opsRevision ?? 0)
  ])).digest('hex');
  return { id, nickName, memberStatus, level, growth, scores, balanceCents, version };
}

async function members({ tx, command, event, now }) {
  const { query = '', cursor } = event;
  if (typeof query !== 'string' || Array.from(query).length > 24 || /[\x00-\x1f\x7f-\x9f]/.test(query)) {
    fail('OPS_INVALID', '请输入 24 个字符以内的会员昵称');
  }
  const where = {};
  if (query.trim()) where.nickName = query.trim();
  if (cursor != null && cursor !== '') {
    const id = typeof cursor === 'string' && cursor.length <= 256 && decodeCursor(cursor);
    if (!validId(id) || encodeCursor({ _id:id }) !== cursor) fail('OPS_INVALID_CURSOR', '分页位置已失效，请刷新');
    where._id = command.gt(id);
  }
  const users = tx.collection('users');
  const source = Object.keys(where).length ? users.where(where) : users;
  const { data } = await source.orderBy('_id','asc').limit(PAGE_SIZE + 1).get();
  const hasMore = data.length > PAGE_SIZE;
  const items = data.slice(0, PAGE_SIZE).map(row => view(projectMember(row, now)));
  return { items, nextCursor:hasMore ? encodeCursor(data[PAGE_SIZE - 1]) : null, hasMore };
}

async function target({ tx, event, now }, adjusting = false) {
  if (!validId(event.id)) fail('OPS_INVALID', '请选择会员');
  const { data:row } = await tx.collection('users').doc(event.id).get();
  if (!row || typeof row._openid !== 'string' || !row._openid) fail('OPS_NOT_FOUND', '会员不存在，请刷新后重试');
  // 按服务端取到的身份复核账户唯一性，避免旧数据重复时跨账户调分或混合流水。
  const member = await getMember(tx, row._openid, now, adjusting);
  if (member._id !== event.id) conflict();
  const profile = view(member);
  return { member, profile };
}

async function member(context) {
  const { member, profile } = await target(context);
  const { data } = await context.tx.collection('scores_log').where({ _openid:member._openid })
    .orderBy('createdAt','desc').orderBy('_id','desc').limit(10).get();
  const logs = data.map(({title,scoresChange,createdAt}) => ({
    title:publicLabel(title, scoresChange < 0 ? '积分支出' : '积分收入', member._openid), scoresChange, createdAt
  }));
  return { ...profile, logs };
}

async function adjust(context) {
  const { tx, now, operatorHash, event } = context;
  const { delta, requestId, version } = event;
  if (!Number.isSafeInteger(delta) || !delta || Math.abs(delta) > 1000000) {
    fail('OPS_INVALID', '单次调整须为非零整数，最多 1000000 分');
  }
  const { member, profile } = await target(context, true);
  if (profile.version !== version) conflict();
  if (!active(member)) fail('OPS_INACTIVE', '仅正常会员可以调整积分');
  if (delta < -member.scores) fail('OPS_INSUFFICIENT', '可用积分不足');
  await changePoints(tx, member, {
    type:'adjust', title:delta > 0 ? '门店补发积分' : '门店扣减积分', delta, requestId, operatorHash, now
  });
  return { remainingScores:member.scores };
}

async function status(context) {
  const { tx, event, now } = context;
  const { memberStatus, version } = event;
  if (!['ACTIVE','SUSPENDED'].includes(memberStatus)) fail('OPS_INVALID', '请选择暂停或恢复会员');
  const { member, profile } = await target(context);
  if (profile.version !== version) conflict();
  if (memberStatus === 'ACTIVE' ? member.memberStatus !== 'SUSPENDED' : !active(member)) {
    fail('OPS_INVALID', '当前状态不支持此操作');
  }
  const result = await tx.collection('users').where({ _id:member._id, _openid:member._openid }).update({
    data:{memberStatus,updatedAt:now,opsRevision:natural((member.opsRevision ?? 0) + 1)}
  });
  if (result.stats.updated !== 1) conflict();
  return {};
}

module.exports = { actions:{ members, member, adjust, status } };
