'use strict';

const { createHash, randomBytes } = require('node:crypto');
const core = require('./core');
const { inventory } = require('./ops-stock');
const { activeOffers } = require('./ops-offers');
const { hash, log } = require('./observability');
const { getMember, changePoints } = require('./club-common');
const { CATALOG, OFFERS, giftId, promoId, keyedId } = require('./catalog');
const { MILESTONES, PAID_STATUSES, collectGoods, progressOf } = require('./collection-core');

const DAY = 86400000;
const ownerOf = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const ok = data => ({ success: true, data });
const fail = (code, errMsg) => ({ success: false, code, errMsg });
const doc = async (source, table, key) => (await source.collection(table).doc(key).get()).data;
const active = member => ['ACTIVE', 'NONE'].includes(member.memberStatus);

class InvalidInput extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
function check(value, code = 'INVALID_ARGUMENT', message = '请检查输入内容') {
  if (!value) throw new InvalidInput(code, message);
}

function publicItem(item) {
  const { _id, title, desc, imageUrl, kind, requiredScores, faceValue, faceUnit, minSpendCents } = item;
  return { _id, title, desc, imageUrl, kind, requiredScores, faceValue, faceUnit, minSpendCents };
}

function publicBenefit(row, now) {
  const { _id, benefitCode, scoreItemId, createdAt, expiresAt, clubVersion, source } = row;
  const itemSnapshot = publicItem(row.itemSnapshot || {});
  return {
    _id, benefitCode, scoreItemId, createdAt, expiresAt, clubVersion, source,
    title: row.title || itemSnapshot.title, desc: row.desc || itemSnapshot.desc,
    imageUrl: row.imageUrl || itemSnapshot.imageUrl,
    status: core.effectiveStatus(row, now), itemSnapshot
  };
}

async function listStore(db, event, now) {
  const size = core.pageSize(event.pageSize);
  check(size, 'INVALID_QUERY', '每页商品数量无效');
  const cursor = core.decodeCursor(event.cursor);
  check(!event.cursor || CATALOG.some(row => row._id === cursor), 'INVALID_CURSOR', '分页位置已失效');
  const keys = CATALOG.filter(row => !cursor || row._id > cursor).map(row => row._id);
  if (!keys.length) return { items: [], hasMore: false, nextCursor: null };
  const rows = (await db.collection('scores_store').where({ _id: db.command.in(keys), status: 1 })
    .orderBy('_id', 'asc').limit(CATALOG.length).get()).data;
  const items = rows.map(row => inventory(row, now)).filter(Boolean);
  const hasMore = items.length > size;
  return { items: items.slice(0, size), hasMore, nextCursor: hasMore ? core.encodeCursor(items[size - 1]) : null };
}

async function summary(db, openid, now) {
  const [member, claimed, history, active] = await Promise.all([
    getMember(db, openid, now),
    db.collection('benefits').where({ _openid: openid, source: 'offer', clubVersion: 1 }).limit(OFFERS.length).get(),
    db.collection('idempotency_records').where({ ownerHash: ownerOf(openid), domain: 'club.bindGift', status: 'DONE' })
      .orderBy('createdAt', 'desc').orderBy('_id', 'desc').limit(50).get(),
    activeOffers(db,db.command)
  ]);
  const { level, scores, growth, balanceCents, memberStatus } = member;
  const offers = active.map(({ id, title, desc, faceValue, minSpendCents, days }) => ({
    id, title, desc, faceValue, minSpendCents, days, claimed: claimed.data.some(row => row.offerId === id)
  }));
  const gifts = history.data.map(({ result, createdAt }) => ({
    title: result.title, amountCents: result.amountCents, createdAt
  }));
  return { enabled: true, level, scores, growth, balanceCents, memberStatus, offers, gifts };
}

async function ledger(db, openid, event) {
  const size = core.pageSize(event.pageSize);
  check(size, 'INVALID_QUERY', '每页记录数量无效');
  const cursor = core.decodeBenefitCursor(event.cursor);
  check(!event.cursor || (cursor && Number.isSafeInteger(cursor.createdAt) && cursor.id.length <= 128),
    'INVALID_CURSOR', '分页位置已失效');
  const command = db.command;
  const owner = { _openid: openid };
  const criteria = cursor ? command.and([owner, command.or([
    { createdAt: command.lt(cursor.createdAt) },
    command.and([{ createdAt: cursor.createdAt }, { _id: command.lt(cursor.id) }])
  ])]) : owner;
  const rows = (await db.collection('scores_log').where(criteria)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc').limit(size + 1).get()).data;
  const hasMore = rows.length > size;
  const items = rows.slice(0, size).map(({ _id, title, scoresChange, type, createdAt }) => ({
    _id, title: title || (scoresChange < 0 ? '积分支出' : '积分收入'), scoresChange, type, createdAt
  }));
  return { items, hasMore, nextCursor: hasMore ? core.encodeBenefitCursor(items[size - 1]) : null };
}

async function updateOne(tx, table, filter, data) {
  const updated = await tx.collection(table).where(filter).update({ data });
  check(updated.stats.updated === 1, 'CLUB_CONFLICT', '状态已变更，请刷新后重试');
}

function makeBenefitCode() {
  return 'TS' + randomBytes(12).toString('hex').toUpperCase();
}

async function issue(tx, openid, item, source, now, expiresAt) {
  const benefitCode = makeBenefitCode();
  const data = {
    _openid: openid, scoreItemId: item._id || item.id, source, clubVersion: 1,
    itemSnapshot: publicItem(item), status: 'ACTIVE', benefitCode, createdAt: now, expiresAt
  };
  if (source === 'offer') {
    data._id = 'offer_' + ownerOf(openid, item.id);
    data.offerId = item.id;
  }
  await tx.collection('benefits').add({ data });
  return { benefitCode, status: data.status, title: item.title, expiresAt };
}

async function grant(tx, openid, offerId, now, command) {
  const offers = (await activeOffers(tx,command)).filter(o => offerId === 'all' ? o.id !== 'welfare59' : o.id === offerId);
  check(offers.length, 'OFFER_UNAVAILABLE', '活动已暂停，请刷新查看其他优惠');
  const claimed = (await tx.collection('benefits').where({ _openid: openid, source: 'offer', clubVersion: 1 })
    .limit(OFFERS.length).get()).data;
  const available = offers.filter(o => !claimed.some(row => row.offerId === o.id));
  check(available.length, 'ALREADY_CLAIMED', '该优惠券已领取，请到我的券查看');
  for (const item of available) await issue(tx, openid, item, 'offer', now, now + item.days * DAY);
  return { claimed: available.length, offerIds: available.map(o => o.id) };
}

async function redeem(tx, member, event, now) {
  const { scoreItemId, requestId } = event;
  check(CATALOG.some(item => item._id === scoreItemId), 'ITEM_UNAVAILABLE', '该商品暂不可兑换');
  const row = await doc(tx, 'scores_store', scoreItemId);
  const item = inventory(row, now);
  check(item, 'ITEM_UNAVAILABLE', '该商品暂不可兑换');
  check(item.stock > 0, 'OUT_OF_STOCK', '该商品已兑完');
  check(member.scores >= item.requiredScores, 'INSUFFICIENT_SCORES', '积分不足');
  await updateOne(tx, 'scores_store', { _id: scoreItemId, status: 1, stock: item.stock },
    { stock: item.stock - 1, redeemCount: row.redeemCount + 1, updatedAt: now });
  await changePoints(tx, member, {
    delta: -item.requiredScores, type: 'redeem', title: item.title, scoreItemId, now, requestId
  });
  const issued = await issue(tx, member._openid, item, 'redeem', now, item.expireTime || now + 30 * DAY);
  const result = { ...issued, remainingScores: member.scores };
  await tx.collection('benefit_redemptions').add({ data: {
    _id: 'club_' + ownerOf(member._openid, requestId), _openid: member._openid, requestId, scoreItemId, result, createdAt: now
  } });
  return result;
}

// 令牌不落库，单账户只有一个有效版本。更新或使用后原码立即失效。
function codeFor(ownerHash, nonce, secret) {
  const digits = parseInt(keyedId('code', [ownerHash, nonce], secret).slice(0, 12), 16) % 1e12;
  return String(digits).padStart(12, '0');
}

function record(domain, ownerHash, idempotencyKey, requestHash, result, now) {
  return { domain, ownerHash, idempotencyKey, requestHash, result, status: 'DONE', createdAt: now, updatedAt: now };
}

async function purchasedGoods(db, openid, threshold = 0) {
  const goods = new Set();
  const orderIds = [];
  const pageSize = 50;
  let cursor;
  for (;;) {
    const filter = { _openid: openid, status: db.command.in(PAID_STATUSES) };
    if (cursor) filter._id = db.command.gt(cursor);
    const { data } = await db.collection('orders').where(filter).orderBy('_id', 'asc').limit(pageSize).get();
    for (const order of data) {
      const count = goods.size;
      collectGoods([order], goods);
      if (count < threshold && goods.size > count) orderIds.push(order._id);
    }
    if (data.length < pageSize) return { goods, orderIds };
    cursor = data[data.length - 1]._id;
  }
}

async function collectionReceipts(source, ownerHash) {
  const { data } = await source.collection('idempotency_records')
    .where({ domain: 'club.claimCollection', ownerHash, status: 'DONE' })
    .orderBy('_id', 'asc').limit(MILESTONES.length).get();
  return data;
}

async function collection(db, openid, now) {
  const [{ goods }, receipts, member] = await Promise.all([
    purchasedGoods(db, openid), collectionReceipts(db, ownerOf(openid)), getMember(db, openid, now)
  ]);
  return progressOf(goods, receipts.map(row => row.result.threshold), member.scores);
}

async function claimCollection(db, openid, { action, threshold, requestId }, now) {
  const milestone = MILESTONES.find(item => item.threshold === threshold);
  check(milestone && core.makeRequestId(requestId));
  const ownerHash = ownerOf(openid);
  const requestKey = ownerOf(action, requestId);
  const fingerprint = ownerOf(action, threshold);
  const { goods, orderIds } = await purchasedGoods(db, openid, threshold);
  const tx = await db.startTransaction();
  const checkRequest = receipts => {
    const previous = receipts.find(row => row.idempotencyKey === requestKey);
    check(!previous || previous.requestHash === fingerprint, 'REQUEST_CONFLICT', '本次请求与原操作不一致');
  };
  try {
    const receipts = await collectionReceipts(tx, ownerHash);
    checkRequest(receipts);
    const claimed = receipts.map(row => row.result.threshold);
    const member = await getMember(tx, openid, now, true);
    check(active(member), 'MEMBER_INACTIVE', '此会员账户暂不可用，请联系门店');
    if (claimed.includes(threshold)) {
      await tx.rollback();
      return { ...ok({ ...progressOf(goods, claimed, member.scores), awarded: 0 }), idempotent: true };
    }
    // 事务只复核足以证明达标的订单，避免将全部历史订单写进事务回放包。
    const verified = new Set();
    if (goods.size >= threshold) {
      const orders = await tx.collection('orders').where({ _openid: openid, _id: db.command.in(orderIds) })
        .orderBy('_id', 'asc').limit(orderIds.length).get();
      collectGoods(orders.data, verified);
    }
    check(verified.size >= threshold, 'COLLECTION_NOT_READY', '点亮的蛋糕款数还未达到领取条件');
    const awarded = milestone.points;
    await changePoints(tx, member, {
      delta: awarded, type: 'collection', title: '蛋糕图鉴 · 点亮 ' + threshold + ' 款', threshold, now, requestId
    });
    const entry = record(action, ownerHash, requestKey, fingerprint, { threshold, awarded }, now);
    const _id = 'club_collection_' + ownerOf(ownerHash, threshold);
    await tx.collection('idempotency_records').add({ data: { ...entry, _id } });
    await tx.commit();
    return ok({ ...progressOf(goods, claimed.concat(threshold), member.scores), awarded });
  } catch (error) {
    await tx.rollback();
    // 并发领取只允许一笔入账，另一笔在能确认已领取时返回最新进度。
    if (!(error instanceof InvalidInput)) {
      const receipts = await collectionReceipts(db, ownerHash);
      checkRequest(receipts);
      if (receipts.some(row => row.result.threshold === threshold)) {
        return { ...ok({ ...await collection(db, openid, now), awarded: 0 }), idempotent: true };
      }
    }
    throw error;
  }
}

async function issueCode(tx, ownerHash, member, requestKey, secret, now) {
  const id = 'club_pass_' + ownerHash;
  const old = await doc(tx, 'idempotency_records', id);
  if (old && old.requestHash === requestKey) {
    check(old.expiresAt > now && old.status === 'ACTIVE', 'CODE_INVALID', '会员码已过期，请刷新');
    return { token: codeFor(ownerHash, old.nonce, secret), expiresAt: old.expiresAt };
  }
  const recent = (old?.recent || []).filter(item => item.expiresAt > now);
  check(!recent.some(item => item.key === requestKey), 'CODE_INVALID', '该会员码已被刷新');
  check(recent.length < 30, 'TOO_MANY_ATTEMPTS', '刷新过快，请稍后重试');
  const nonce = randomBytes(16).toString('hex');
  const token = codeFor(ownerHash, nonce, secret);
  const tokenHash = keyedId('verify', [token], secret);
  const expiresAt = now + 30000;
  const data = {
    ...record('club.pass', ownerHash, 'current', requestKey, { level: member.level }, now),
    status: 'ACTIVE', expiresAt, tokenHash, nonce, memberId: member._id,
    recent: recent.concat({ key: requestKey, expiresAt })
  };
  await tx.collection('idempotency_records').doc(id).set({ data });
  return { token, expiresAt };
}

async function verify(tx, tokenHash, now) {
  const rows = (await tx.collection('idempotency_records').where({ domain: 'club.pass', tokenHash, status: 'ACTIVE' })
    .limit(2).get()).data;
  if (rows.length !== 1 || !Number.isSafeInteger(rows[0].expiresAt) || rows[0].expiresAt <= now) return null;
  const pass = rows[0];
  // 出示后停用或删除的账号不能通过核验，等级也按核验时的账户状态计算。
  if (!pass.memberId) return null;
  const owner = await doc(tx, 'users', pass.memberId);
  if (!owner?._openid || ownerOf(owner._openid) !== pass.ownerHash) return null;
  const member = await getMember(tx, owner._openid, now);
  if (!active(member) || member._id !== pass.memberId) return null;
  await updateOne(tx, 'idempotency_records', { _id: pass._id, tokenHash, status: 'ACTIVE' }, { status: 'USED', updatedAt: now });
  return { verified: true, level: member.level };
}

function credentials(event, secret) {
  if (event.action === 'club.bindGift') {
    check(typeof event.cardNo === 'string' && /^[a-zA-Z0-9-]{6,32}$/.test(event.cardNo) &&
      typeof event.pin === 'string' && /^[a-zA-Z0-9]{6,32}$/.test(event.pin));
    return giftId(event.cardNo, event.pin, secret);
  }
  if (event.action === 'club.promo') {
    check(typeof event.code === 'string' && /^[a-zA-Z0-9_-]{4,32}$/.test(event.code));
    return promoId(event.code, secret);
  }
  if (event.action === 'club.verify') {
    check(typeof event.token === 'string' && /^\d{12}$/.test(event.token));
    return keyedId('verify', [event.token], secret);
  }
  return null;
}

async function eligiblePromo(tx, key, now) {
  const item = await doc(tx, 'public_config', key);
  if (item?.status !== 'ACTIVE' || !Number.isSafeInteger(item.expiresAt) || item.expiresAt <= now) return null;
  if (key.startsWith('club_gift_')) return Number.isSafeInteger(item.amountCents) && item.amountCents > 0 ? item : null;
  return Number.isSafeInteger(item.stock) && item.stock > 0 && OFFERS.some(o => o.id === item.offerId) ? item : null;
}

async function usePromo(tx, openid, member, item, ownerHash, now, command) {
  const { _id, amountCents, stock } = item;
  if (_id.startsWith('club_gift_')) {
    const balanceCents = member.balanceCents + amountCents;
    check(Number.isSafeInteger(balanceCents), 'CLUB_DATA_INVALID', '会员余额异常，请联系门店');
    await updateOne(tx, 'public_config', { _id, status: 'ACTIVE', amountCents }, { status: 'BOUND', ownerHash, boundAt: now });
    await updateOne(tx, 'users', { _id: member._id, _openid: openid }, { balanceCents, updatedAt: now });
    return { title: '甜讯礼品卡', amountCents, balanceCents };
  }
  const result = await grant(tx, openid, item.offerId, now, command);
  await updateOne(tx, 'public_config', { _id, status: 'ACTIVE', stock }, { stock: stock - 1, updatedAt: now });
  return result;
}

const BAD_INPUT = {
  'club.verify': ['CODE_INVALID', '会员码无效或已过期，请重新出示'],
  'club.promo': ['PROMO_UNAVAILABLE', '优惠码无效或已兑完'],
  'club.bindGift': ['GIFT_UNAVAILABLE', '礼品卡无法绑定，请确认卡密或联系门店']
};

// 只有失败计数能在卡密错误时提交。必须先完成检查再创建会员、发券或写入余额。
async function checkedCredential(tx, key, action, ownerHash, now) {
  const id = 'club_limit_' + ownerOf(ownerHash, action);
  const limit = await doc(tx, 'idempotency_records', id);
  const errors = (limit?.result?.errors || []).filter(time => time > now - 600000);
  check(errors.length < 5, 'TOO_MANY_ATTEMPTS', '尝试次数过多，请 10 分钟后重试');
  const item = action === 'club.verify' ? await verify(tx, key, now) : await eligiblePromo(tx, key, now);
  if (item) return item;
  const entry = record('club.limit', ownerHash, action, id, { errors: errors.concat(now) }, now);
  await tx.collection('idempotency_records').doc(id).set({ data: entry });
  return null;
}

function validFields(event, names) {
  const allowed = ['action', 'requestId', 'userInfo', 'tcbContext', ...names];
  check(Object.keys(event).every(key => allowed.includes(key)));
}

const FIELDS = {
  'club.summary': [],
  'club.collection': [],
  'club.claimCollection': ['threshold'],
  'club.ledger': ['pageSize', 'cursor'],
  'club.claim': ['offerId'],
  'club.promo': ['code'],
  'club.bindGift': ['cardNo', 'pin'],
  'club.code': [],
  'club.verify': ['token'],
  listStore: ['cursor', 'pageSize'],
  redeem: ['scoreItemId']
};

async function executeWrite(db, openid, event, isAdmin, secret, now) {
  const { action, requestId, scoreItemId, offerId } = event;
  check(core.makeRequestId(requestId), 'INVALID_ARGUMENT', '请求编号无效');
  if (action === 'club.claim') check(offerId === 'all' || OFFERS.some(o => o.id === offerId));
  if (action === 'redeem') check(typeof scoreItemId === 'string' && scoreItemId.length <= 128);
  const ownerHash = ownerOf(openid);
  const requestKey = ownerOf(action, requestId);
  const id = 'club_op_' + ownerOf(ownerHash, requestKey);
  const tx = await db.startTransaction();
  try {
    if (action === 'club.verify') {
      check(await isAdmin(openid, tx) && process.env.FEATURE_STAFF_ENABLED === 'true', 'FORBIDDEN', '无核验权限');
    }
    const key = credentials(event, secret);
    const fingerprint = ownerOf(action, key, scoreItemId, offerId);
    if (action !== 'club.code') {
      const existing = await doc(tx, 'idempotency_records', id);
      if (existing) {
        check(existing.ownerHash === ownerHash && existing.requestHash === fingerprint && existing.status === 'DONE',
          'REQUEST_CONFLICT', '本次请求与原操作不一致');
        await tx.rollback();
        return { ...ok(existing.result), idempotent: true };
      }
    }
    const item = key && await checkedCredential(tx, key, action, ownerHash, now);
    if (key && !item) {
      await tx.commit();
      return fail(...BAD_INPUT[action]);
    }
    let result;
    if (action === 'club.verify') {
      result = item;
    } else {
      const member = await getMember(tx, openid, now, true);
      check(active(member), 'MEMBER_INACTIVE', '此会员账户暂不可用，请联系门店');
      if (action === 'club.code') {
        result = await issueCode(tx, ownerHash, member, requestKey, secret, now);
      } else if (action === 'redeem') {
        result = await redeem(tx, member, event, now);
      } else if (action === 'club.claim') {
        result = await grant(tx, openid, offerId, now, db.command);
      } else {
        result = await usePromo(tx, openid, member, item, ownerHash, now, db.command);
      }
    }
    if (action !== 'club.code') {
      const data = record(action, ownerHash, requestKey, fingerprint, result, now);
      await tx.collection('idempotency_records').add({ data: { ...data, _id: id } });
    }
    await tx.commit();
    return ok(result);
  } catch (error) {
    await tx.rollback();
    throw error;
  }
}

async function handle(db, openid, event, isAdmin) {
  const { action } = event;
  if (process.env.MP_CLUB_ENABLED !== 'true') {
    return action === 'club.summary' ? ok({ enabled: false }) : fail('CLUB_DISABLED', '会员服务暂未开放');
  }
  if (!Object.hasOwn(FIELDS, action)) return fail('FORBIDDEN_ACTION', '不支持的会员操作');
  const start = Date.now();
  try {
    validFields(event, FIELDS[action]);
    if (event.cursor != null) check(typeof event.cursor === 'string' && event.cursor.length <= 512, 'INVALID_CURSOR', '分页位置已失效');
    if (action === 'club.summary') return ok(await summary(db, openid, start));
    if (action === 'club.collection') return ok(await collection(db, openid, start));
    if (action === 'club.ledger') return ok(await ledger(db, openid, event));
    if (action === 'listStore') return ok(await listStore(db, event, start));
    const result = action === 'club.claimCollection'
      ? await claimCollection(db, openid, event, start)
      : await executeWrite(db, openid, event, isAdmin, process.env.MP_CLUB_SECRET, start);
    log('log', 'benefitService', action, { userHash: hash(openid), requestIdHash: hash(event.requestId),
      durationMs: Date.now() - start, errorCode: result.code || 'OK' });
    return result;
  } catch (error) {
    if (error instanceof InvalidInput || ['CLUB_DATA_INVALID', 'CLUB_DUPLICATE', 'CLUB_NOT_CONFIGURED'].includes(error.code)) {
      return fail(error.code, error.message);
    }
    log('error', 'benefitService', action, {
      userHash: hash(openid), requestIdHash: hash(event.requestId), durationMs: Date.now() - start, errorCode: 'CLUB_FAILED'
    });
    return fail('CLUB_FAILED', '操作未确认，请先查看账户记录');
  }
}

module.exports = { handle, publicBenefit, makeBenefitCode };
