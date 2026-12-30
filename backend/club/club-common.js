'use strict';

const { createHash } = require('node:crypto');
const { thresholds, natural, fail, quote } = require('./club-pricing');
const YEAR = 365 * 86400000;

const sum = lots => natural(lots.reduce((n,row) => n + natural(row?.amount), 0));

async function save(tx, member, data) {
  const result = await tx.collection('users').where({_id:member._id, _openid:member._openid}).update({data});
  if (result?.stats?.updated !== 1) fail('CLUB_DATA_INVALID','账户已变化，请刷新');
}

async function logChange(tx, member, {type,title,now,orderId,requestId,scoreItemId,delta,operatorHash,threshold}, change) {
  const data = { _openid: member._openid, type, title, scoresChange: change, currentScores: member.scores, createdAt: now };
  if (orderId) data.orderId = orderId;
  if (requestId) data.requestId = requestId;
  if (scoreItemId) data.scoreItemId = scoreItemId;
  if (type === 'adjust') Object.assign(data, { source:'admin', operatorHash, adjustmentDelta:delta });
  if (type === 'collection') Object.assign(data, { threshold, awarded:delta });
  await tx.collection('scores_log').add({data});
}

async function getMember(source, openid, now, create = false) {
  if (!openid || !Number.isSafeInteger(now)) fail('CLUB_DATA_INVALID','无法读取会员信息');
  const users = source.collection('users');
  const records = (await users.where({_openid:openid}).limit(2).get()).data;
  if (records.length > 1) fail('CLUB_DUPLICATE','会员账户需门店确认');
  let row = records[0];
  if (!row) {
    row = { _id:null, _openid:openid, memberStatus:'ACTIVE', scores:0, growth:0, balanceCents:0, createdAt:now };
    if (create) {
      row._id = 'club_' + createHash('sha256').update(openid).digest('hex').slice(0,32);
      await users.add({data:row});
    }
  }
  const member = projectMember(row, now);
  const expired = (row.scores ?? 0) - member.scores;
  if (create && expired) {
    await save(source, member, {scores:member.scores,scoreLots:member.scoreLots,updatedAt:now});
    await logChange(source,member,{type:'expire',title:'积分到期',now},-expired);
  }
  return member;
}

// 会员列表和顾客账户共用到期口径。查询列表时不写入账本，也不为每行重复查询。
function projectMember(row, now) {
  const member = { ...row, scores:natural(row.scores ?? 0), growth:natural(row.growth ?? 0),
    balanceCents:natural(row.balanceCents ?? 0), scoreDebt:natural(row.scoreDebt ?? row.pointsDebt ?? 0),
    frozenLots:row.frozenLots ?? [], memberStatus:row.memberStatus || 'NONE' };
  member.level = ['SUSPENDED','EXPIRED'].includes(member.memberStatus) ? 1 :
    thresholds.filter(threshold => member.growth >= threshold).length;
  // 历史存量无获得日期，保留原有效期。新赠分按批次先到期先使用。
  const lots = row.scoreLots ?? [];
  if (!Array.isArray(lots) || !Array.isArray(member.frozenLots) || sum(lots) > member.scores) {
    fail('CLUB_DATA_INVALID','积分批次与余额不一致，请联系门店');
  }
  for (const lot of member.frozenLots) {
    if (!lot?.orderId || !natural(lot.amount)) fail('CLUB_DATA_INVALID','冻结积分记录无效');
    natural(lot.expiresAt);
  }
  const legacy = member.scores - sum(lots);
  member.scoreLots = lots.filter(lot => natural(lot.expiresAt) > now);
  member.scores = legacy + sum(member.scoreLots);
  return member;
}

async function changePoints(tx, member, event) {
  const { type, delta, now, orderId } = event;
  if (!member._id || !Number.isSafeInteger(delta) || !Number.isSafeInteger(now)) fail('CLUB_DATA_INVALID','积分变动无效');
  const valid = (type === 'award' && delta > 0) || (type === 'redeem' && delta < 0)
    || (type === 'freeze' && delta < 0) || (type === 'unfreeze' && delta > 0)
    || (type === 'refund' && delta <= 0);
  const adjustment = type === 'adjust' && delta !== 0 && Math.abs(delta) <= 1000000 && event.requestId && event.operatorHash;
  const collection = type === 'collection' && delta > 0 && event.requestId && !orderId &&
    Number.isSafeInteger(event.threshold) && event.threshold > 0;
  if (!adjustment && !collection && (!valid || (type !== 'redeem' && !orderId))) fail('CLUB_DATA_INVALID','积分变动类型与金额不匹配');
  const old = member.scores;
  const lots = member.scoreLots.map(lot => ({ ...lot })).sort((a,b) => a.expiresAt - b.expiresAt);
  const held = member.frozenLots.filter(lot => lot.orderId === orderId);
  if (type === 'refund' || type === 'unfreeze') member.frozenLots = member.frozenLots.filter(lot => lot.orderId !== orderId);
  if (type === 'unfreeze') {
    if (!orderId || delta !== sum(held)) fail('CLUB_DATA_INVALID','冻结积分不匹配');
    // 其他订单退款可能已产生欠分。按原有效期恢复，先抵扣欠分。
    held.sort((a,b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity));
    for (const {amount,expiresAt} of held) {
      if (expiresAt && expiresAt <= now) continue;
      const paid = Math.min(member.scoreDebt,amount);
      member.scoreDebt -= paid;
      member.scores += amount - paid;
      if (expiresAt && amount > paid) lots.push({amount:amount-paid,expiresAt});
    }
  } else if (delta > 0) {
    const paid = Math.min(member.scoreDebt,delta);
    member.scoreDebt -= paid;
    member.scores += delta - paid;
    if (delta > paid) lots.push({amount:delta-paid,expiresAt:now + YEAR});
  } else if (delta < 0) {
    if (type !== 'refund' && old < -delta) fail('INSUFFICIENT_SCORES','积分不足');
    if (type === 'freeze' && (!orderId || held.length)) fail('CLUB_DATA_INVALID','积分已冻结');
    let need = Math.min(old,-delta);
    member.scoreDebt += -delta - need;
    member.scores -= need;
    for (const lot of lots) {
      if (!need) break;
      const amount = Math.min(lot.amount, need);
      if (type === 'freeze') member.frozenLots.push({orderId,amount,expiresAt:lot.expiresAt});
      lot.amount -= amount;
      need -= amount;
    }
    if (need && type === 'freeze') member.frozenLots.push({orderId,amount:need,expiresAt:0});
  }
  member.scoreLots = lots.filter(lot => lot.amount);
  const {scores,scoreLots,frozenLots,scoreDebt} = member;
  natural(scores);
  natural(scoreDebt);
  await save(tx, member, {scores,scoreLots,frozenLots,scoreDebt,updatedAt:now,
    ...(adjustment ? {opsRevision:natural((member.opsRevision ?? 0) + 1)} : {})});
  await logChange(tx,member,event,scores-old);
  return member;
}

module.exports = { getMember, projectMember, changePoints, quote };
