'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const test = require('node:test');
const vm = require('node:vm');
const { actions } = require('../backend/club/benefitService/ops-gifts');
const { giftId } = require('../backend/club/benefitService/catalog');
const { database } = require('../backend/postgres/adapter/mini-pg');
const { createDb } = require('./helpers/club-db');
const bundle = require('../scripts/build-club').assemble().get('mp_benefitService');

const DAY = 86400000;
const now = Date.UTC(2026, 11, 29);
const face = { amountCents: 16800, days: 30 };

function fixture() {
  const secret = randomBytes(32).toString('hex');
  const db = createDb();
  const logs = [];
  const env = { MP_CLUB_ENABLED: 'true', MP_CLUB_SECRET: secret };
  const logger = { log: (...args) => logs.push(args), error: (...args) => logs.push(args) };
  // 用实际顾客端候选模块读写同一份模拟数据，不在测试里另写绑卡规则。
  function load(name) {
    if (!name.startsWith('.')) return require(name);
    const filename = name.slice(2) + '.js';
    const module = { exports: {} };
    const run = vm.compileFunction(bundle.get(filename), ['module', 'exports', 'require', 'process', 'console', 'Date'], { filename });
    run(module, module.exports, load, { env }, logger, { now: () => now });
    return module.exports;
  }
  const club = load('./club');
  const bind = ({ cardNo, pin }, user = 'customer', requestId = 'test-bind-0001') =>
    club.handle(db, user, { action: 'club.bindGift', cardNo, pin, requestId });
  const invoke = (tx, name, event, at) => actions[name]({ tx, command: db.command, event, now: at, secret, role: 'super_admin' });
  async function run(name, event = {}, at = now) {
    const tx = await db.startTransaction();
    try {
      const data = await invoke(tx, name, event, at);
      await tx.commit();
      return data;
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }
  return { db, run, invoke, bind, secret, logs };
}

test('后台新发礼卡可直接在顾客端一次性入账，列表及数据库不含卡密', async () => {
  const { run, db, secret, bind, logs } = fixture();
  const card = await run('issueGift', face);
  const [record] = db.rows('public_config');
  assert.match(card.cardNo, /^TS\d{16}$/);
  assert.match(card.pin, /^[A-Z2-9]{12}$/);
  assert.equal(card.last4, card.cardNo.slice(-4));
  assert.equal(card.expiresAt, now + 30 * DAY);
  assert.equal(record._id, giftId(card.cardNo, card.pin, secret));
  assert.equal((await bind(card)).data.balanceCents, face.amountCents);
  assert.equal((await bind(card)).idempotent, true);
  assert.equal((await bind(card, 'other')).code, 'GIFT_UNAVAILABLE');
  assert.deepEqual(db.rows('users').map(row => row.balanceCents), [face.amountCents]);
  const list = await run('gifts', {}, card.expiresAt);
  assert.deepEqual(list.items, [{ id: card.id, last4: card.last4, amountCents: face.amountCents,
    status: 'BOUND', expiresAt: card.expiresAt, createdAt: now, version: record.version }]);
  for (const value of [record._id, db.rows('public_config')[0].ownerHash, 'customer']) {
    assert.equal(JSON.stringify(list).includes(value), false);
  }
  const saved = JSON.stringify([record, list, db.rows('idempotency_records'), logs]);
  for (const value of [secret, card.cardNo, card.pin]) assert.equal(saved.includes(value), false);
  await assert.rejects(run('voidGift', list.items[0]), { code: 'OPS_GIFT_UNAVAILABLE' });
});

test('发卡校验整数面额、有效期和活动配置，失败不留记录', async () => {
  const { db, run } = fixture();
  for (const amountCents of [0, -5, '500', 2.1, 1000000, Infinity, null]) {
    await assert.rejects(run('issueGift', { ...face, amountCents }), { code: 'OPS_INVALID' });
  }
  for (const days of [0, -1, 1.5, '1', 1096, NaN]) {
    await assert.rejects(run('issueGift', { ...face, days }), { code: 'OPS_INVALID' });
  }
  await assert.rejects(actions.issueGift({ tx: db, event: face, now, secret: '' }), { code: 'CLUB_NOT_CONFIGURED' });
  assert.equal(db.rows('public_config').length, 0);
  const minimum = await run('issueGift', { amountCents: 1, days: 1 });
  const maximum = await run('issueGift', { amountCents: 999999, days: 1095 });
  assert.equal(minimum.expiresAt, now + DAY);
  assert.equal(maximum.expiresAt, now + 1095 * DAY);
});

test('同毫秒多笔发行稳定翻页，游标无主键，旧预置卡和其他配置保持独立', async () => {
  const { db, run, secret, bind } = fixture();
  const old = { cardNo: 'LEGACY01', pin: 'LegacyPin' };
  const key = giftId(old.cardNo, old.pin, secret);
  db.rows('public_config').push({ _id: key, amountCents: 8899, status: 'ACTIVE', expiresAt: now + DAY },
    { _id: 'other', kind: 'campaign', status: 'ACTIVE' });
  const batch = [];
  for (let i = 0; i < 23; ++i) batch.push(await run('issueGift', face));
  const latest = await run('issueGift', face, now + 1);
  const first = await run('gifts');
  assert.equal(first.hasMore, true);
  assert.equal(first.items.length, 20);
  const cursor = Buffer.from(first.nextCursor, 'base64url').toString();
  assert.equal(cursor, now + ':' + first.items[19].id);
  const last = await run('gifts', { cursor: first.nextCursor });
  assert.equal(last.hasMore, false);
  assert.equal(last.nextCursor, null);
  assert.deepEqual(first.items.concat(last.items).map(item => item.id), [latest.id, ...batch.map(item => item.id).sort().reverse()]);
  for (const bad of [[], 1, true, 'invalid', first.nextCursor + '!', 'x'.repeat(73)]) {
    await assert.rejects(run('gifts', { cursor: bad }), { code: 'OPS_CURSOR' });
  }
  assert.equal((await bind(old)).data.balanceCents, 8899);
});

test('作废拒绝假版本、旧版本、过期和重复提交，已作废礼卡无法入账', async () => {
  const { db, run, bind } = fixture();
  const card = await run('issueGift', face);
  const [row] = (await run('gifts')).items;
  await assert.rejects(run('voidGift', { id: row.id, version: 1 }), { code: 'OPS_INVALID' });
  await assert.rejects(run('voidGift', { id: row.id, version: '0'.repeat(32) }), { code: 'OPS_CONFLICT' });
  assert.equal((await run('gifts', {}, card.expiresAt)).items[0].status, 'EXPIRED');
  await assert.rejects(run('voidGift', row, card.expiresAt), { code: 'OPS_GIFT_UNAVAILABLE' });
  assert.equal(db.rows('public_config')[0].status, 'ACTIVE');
  await run('voidGift', row);
  const [voided] = (await run('gifts')).items;
  assert.equal(voided.status, 'VOID');
  assert.notEqual(voided.version, row.version);
  await assert.rejects(run('voidGift', voided), { code: 'OPS_GIFT_UNAVAILABLE' });
  assert.equal((await bind(card)).code, 'GIFT_UNAVAILABLE');
  assert.equal(db.rows('users').length, 0);
});

test('顾客在作废事务提交前抢先绑卡，作废事务冲突回滚，发卡异常回滚无残留', async () => {
  const { db, run, invoke, bind } = fixture();
  const tx = await db.startTransaction();
  await invoke(tx, 'issueGift', face, now);
  await tx.rollback();
  assert.equal(db.rows('public_config').length, 0);
  const card = await run('issueGift', face);
  const pending = await db.startTransaction();
  await invoke(pending, 'voidGift', (await run('gifts')).items[0], now);
  assert.equal((await bind(card)).success, true);
  await assert.rejects(pending.commit(), /transaction conflict/);
  await pending.rollback();
  assert.equal(db.rows('public_config')[0].status, 'BOUND');
  assert.equal(db.rows('users')[0].balanceCents, face.amountCents);
});

test('PostgreSQL 适配器发卡和作废的预演与提交均无明文卡密，作废带状态及版本约束', async () => {
  const batches = [];
  let row;
  const db = database(['public_config'], async batch => {
    batches.push(structuredClone(batch));
    return batch.ops.map(op => {
      if (op.action === 'add') {
        if (!batch.preview) row = { ...op.body, _id: op.id };
        return op.id;
      }
      if (op.action === 'get') return [row];
      return 1;
    });
  });
  const tx = await db.startTransaction();
  const card = await actions.issueGift({ tx, event: face, now, secret: randomBytes(32).toString('hex') });
  await tx.commit();
  const command = db.command;
  const list = await actions.gifts({ tx: db, event: {}, now, command });
  const pending = await db.startTransaction();
  await actions.voidGift({ tx: pending, event: list.items[0], now, command });
  await pending.commit();
  assert.deepEqual(batches.map(batch => batch.preview), [true, false, false, true, true, false]);
  const [read, write] = batches.at(-1).ops;
  assert.equal(read.table, 'mp_public_config');
  assert.equal(write.body.status, 'VOID');
  assert.equal(write.where[0], 'and');
  const predicates = Object.fromEntries(write.where[1].map(([op, key, value]) => [key, [op, value]]));
  assert.deepEqual(predicates._id, ['eq', row._id]);
  assert.deepEqual(predicates.status, ['eq', 'ACTIVE']);
  assert.deepEqual(predicates.version, ['eq', row.version]);
  assert.deepEqual(predicates.expiresAt, ['gt', now]);
  for (const value of [card.cardNo, card.pin]) assert.equal(JSON.stringify(batches).includes(value), false);
});
