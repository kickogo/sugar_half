'use strict';

const { randomBytes, randomInt } = require('node:crypto');
const { giftId } = require('./catalog');

const KIND = 'ops_gift';
const PAGE_SIZE = 20;
const DAY = 86400000;
const REF = /^[a-f0-9]{32}$/;
const randomRef = () => randomBytes(16).toString('hex');
const validRef = value => typeof value === 'string' && REF.test(value);
const validAmount = cents => Number.isSafeInteger(cents) && cents >= 1 && cents <= 999999;

function reject(code, message) {
  throw Object.assign(new Error(message), { code });
}

async function issueGift({ tx, event, now, secret }) {
  const { amountCents, days } = event;
  if (!validAmount(amountCents) || !Number.isSafeInteger(days) || days < 1 || days > 1095) {
    reject('OPS_INVALID', '请填写 0.01 至 9999.99 元的面额和 1 至 1095 天的有效期');
  }
  // 卡号与密码独立生成。数据库主键与顾客绑卡共用，管理端仅使用独立编号。
  const digits = () => String(randomInt(100000000)).padStart(8, '0');
  const cardNo = 'TS' + digits() + digits();
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const pin = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join('');
  const giftRef = randomRef();
  const last4 = cardNo.slice(-4);
  const expiresAt = now + days * DAY;
  await tx.collection('public_config').add({ data: {
    _id: giftId(cardNo, pin, secret), kind: KIND, giftRef, last4, amountCents,
    createdAt: now, expiresAt, status: 'ACTIVE', version: randomRef()
  } });
  return { id: giftRef, cardNo, pin, last4, amountCents, expiresAt };
}

function summary(row, now) {
  const { giftRef, last4, amountCents, createdAt, expiresAt, version, status } = row;
  if (!validRef(giftRef) || !validRef(version) || typeof last4 !== 'string' || !/^\d{4}$/.test(last4)
      || !validAmount(amountCents) || !Number.isSafeInteger(createdAt) || createdAt <= 0
      || !Number.isSafeInteger(expiresAt) || expiresAt <= createdAt
      || !['ACTIVE', 'BOUND', 'VOID', 'EXPIRED'].includes(status)) {
    reject('OPS_GIFT_DATA', '礼品卡记录异常，请联系管理员核对');
  }
  return { id: giftRef, last4, amountCents, createdAt, expiresAt, version,
    status: status === 'ACTIVE' && expiresAt <= now ? 'EXPIRED' : status };
}

function cursorFor(row) {
  return Buffer.from(row.createdAt + ':' + row.id).toString('base64url');
}

function criteria(cursor, command) {
  const base = { kind: KIND };
  if (cursor == null || cursor === '') return base;
  if (typeof cursor !== 'string' || cursor.length > 72) reject('OPS_CURSOR', '礼品卡分页位置无效，请刷新');
  const match = /^([1-9]\d{0,15}):([a-f0-9]{32})$/.exec(Buffer.from(cursor, 'base64url').toString());
  const createdAt = Number(match?.[1]);
  if (!Number.isSafeInteger(createdAt) || cursorFor({ createdAt, id: match[2] }) !== cursor) {
    reject('OPS_CURSOR', '礼品卡分页位置无效，请刷新');
  }
  return command.and([base, command.or([
    { createdAt: command.lt(createdAt) },
    { createdAt, giftRef: command.lt(match[2]) }
  ])]);
}

async function gifts({ tx, command, event, now }) {
  const { data } = await tx.collection('public_config').where(criteria(event.cursor, command))
    .orderBy('createdAt', 'desc').orderBy('giftRef', 'desc').limit(PAGE_SIZE + 1).get();
  const items = data.slice(0, PAGE_SIZE).map(row => summary(row, now));
  const hasMore = data.length > PAGE_SIZE;
  return { items, hasMore, nextCursor: hasMore ? cursorFor(items[items.length - 1]) : null };
}

async function voidGift({ tx, command, event, now }) {
  const { id, version } = event;
  if (!validRef(id) || !validRef(version)) reject('OPS_INVALID', '礼品卡编号或版本无效，请刷新');
  const cards = tx.collection('public_config');
  const filter = { kind: KIND, giftRef: id };
  const { data } = await cards.where(filter).limit(2).get();
  if (data.length !== 1 || summary(data[0], now).status !== 'ACTIVE') {
    reject('OPS_GIFT_UNAVAILABLE', '仅能作废未绑定且仍在有效期内的礼品卡');
  }
  if (version !== data[0].version) reject('OPS_CONFLICT', '礼品卡已发生变化，请刷新');
  // 与顾客绑卡竞争同一条记录。状态、版本、有效期均需在写入时匹配。
  const updated = await cards.where({
    ...filter, _id: data[0]._id, version, status: 'ACTIVE', expiresAt: command.gt(now)
  }).update({ data: { status: 'VOID', voidedAt: now, version: randomRef() } });
  if (updated.stats.updated !== 1) reject('OPS_CONFLICT', '礼品卡已发生变化，请刷新');
  return {};
}

module.exports = { actions: { gifts, issueGift, voidGift } };
