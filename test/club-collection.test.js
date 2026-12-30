'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compileFunction } = require('node:vm');
const { createDb } = require('./helpers/club-db');
const bundle = require('../scripts/build-club').assemble().get('mp_benefitService');
const now = Date.UTC(2026, 11, 29);
const read = { action: 'club.collection' };
const claim = { action: 'club.claimCollection', requestId: 'collection-001', threshold: 3 };
const order = (_id, goods, patch = {}) => ({
  _id, _openid: 'alice', status: 'PAID', items: goods.map(goodsId => ({ goodsId, quantity: 1 })), ...patch
});

function fixture(orders, users = []) {
  const db = createDb({ orders, users });
  const env = { MP_CLUB_ENABLED: 'true' };
  let actor;
  const sdk = { init() {}, protect: fn => fn, database: () => db, getWXContext: () => ({ OPENID: actor }) };
  const cache = new Map([['./mini-sdk', sdk]]);
  function load(name) {
    if (!name.startsWith('.')) return require(name);
    if (cache.has(name)) return cache.get(name);
    const filename = name.slice(2) + '.js';
    const module = { exports: {} };
    const run = compileFunction(bundle.get(filename), ['module', 'exports', 'require', 'process', 'console', 'Date'], { filename });
    run(module, module.exports, load, { env }, { log() {}, error() {} }, { now: () => now });
    cache.set(name, module.exports);
    return module.exports;
  }
  const { main } = load('./index');
  const request = (event, user = 'alice') => {
    actor = user;
    return main(event);
  };
  async function ok(...args) {
    const response = await request(...args);
    assert.equal(response.success, true, JSON.stringify(response));
    return response.data;
  }
  return { db, rows: db.rows, env, request, ok };
}

test('图鉴按本人付款订单翻页，合并规格、数量、复购，过滤退款、附加品及无效行', async () => {
  const { ok, rows } = fixture([
    ...Array.from({ length: 101 }, (_, i) => order('repeat-' + i, ['a'])),
    ...['PENDING_PAY', 'CANCELLED', 'REFUNDED'].map(status => order(status, [status], { status })),
    ...['REQUESTED', 'PROCESSING', 'FAILED', 'SUCCEEDED'].map(refundStatus => order(refundStatus, [refundStatus], { refundStatus })),
    order('x', [], { items: [{ goodsId: 'a', spec: '八寸', quantity: 3 }, { goodsId: 'b', addon: true },
      { goodsId: 'wrong', quantity: 0 }, null, {}, { goodsId: ' ' }, { goodsId: 'x'.repeat(65) }] }),
    order('y', ['other'], { _openid: 'bob' }),
    order('z1', ['c'], { status: 'BAKING', refundStatus: 'NONE' }),
    order('z2', ['d'], { status: 'READY_FOR_PICKUP' }),
    order('z3', ['e'], { status: 'SHIPPING' }),
    order('z4', ['f'], { status: 'FINISHED', refundStatus: 'REJECTED' })
  ]);
  assert.deepEqual(await ok(read), {
    goodsIds: ['a', 'c', 'd', 'e', 'f'], scores: 0,
    milestones: [{ threshold: 3, points: 100, claimed: false }, { threshold: 5, points: 200, claimed: false },
      { threshold: 8, points: 500, claimed: false }]
  });
  assert.deepEqual((await ok({ ...read, userInfo: { openId: 'alice' } }, 'bob')).goodsIds, ['other']);
  assert.equal(rows('users').length, 0);
  assert.equal((await ok({ ...claim, threshold: 5 })).awarded, 200);
});

test('图鉴由服务端校验身份、档位和达标状态，失败不开户也不发奖', async () => {
  const { request, ok, rows, env } = fixture([order('a', ['a', 'b']), order('b', ['c'], { _openid: 'bob' })]);
  assert.equal((await request(read, '')).code, 'UNAUTHENTICATED');
  for (const event of [{ ...read, _openid: 'bob' }, { ...claim, requestId: 'short' }, { ...claim, points: 1000 },
    { ...claim, goodsIds: ['a', 'b', 'c'] }, { ...claim, threshold: '3' }, { ...claim, threshold: 1 }]) {
    assert.equal((await request(event)).code, 'INVALID_ARGUMENT');
  }
  assert.equal((await request(claim)).code, 'COLLECTION_NOT_READY');
  assert.equal(rows('users').length, 0);
  rows('users').push({ _id: 'alice', _openid: 'alice', memberStatus: 'SUSPENDED' });
  assert.equal((await ok(read)).goodsIds.length, 2);
  assert.equal((await request(claim)).code, 'MEMBER_INACTIVE');
  env.MP_CLUB_ENABLED = 'false';
  assert.equal((await request(read)).code, 'CLUB_DISABLED');
  assert.equal((await request(claim)).code, 'CLUB_DISABLED');
  assert.equal(rows('scores_log').length, 0);
  assert.equal(rows('idempotency_records').length, 0);
});

test('三档可分别领取，金额、领取状态与积分流水一致，复用请求号不能换档', async () => {
  const { ok, request, rows } = fixture([order('all', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])]);
  const first = await ok(claim);
  assert.equal(first.awarded, 100);
  assert.equal(first.scores, 100);
  assert.equal(first.milestones[0].claimed, true);
  assert.equal((await ok(claim)).awarded, 0);
  assert.equal((await ok({ ...claim, requestId: 'another-key' })).awarded, 0);
  assert.equal((await request({ ...claim, threshold: 5 })).code, 'REQUEST_CONFLICT');
  assert.equal((await ok({ ...claim, threshold: 8, requestId: 'collection-002' })).awarded, 500);
  assert.equal((await ok({ ...claim, threshold: 5, requestId: 'collection-003' })).awarded, 200);
  const progress = await ok(read);
  assert.equal(progress.scores, 800);
  assert.equal(progress.milestones.every(item => item.claimed), true);
  assert.equal(rows('idempotency_records').length, 3);
  assert.equal(rows('users')[0].growth, 0);
  const history = (await ok({ action: 'club.ledger' })).items;
  assert.equal(history.length, 3);
  assert.equal(history.every(item => item.type === 'collection'), true);
  assert.equal(history.find(item => item.scoresChange === 100).title, '蛋糕图鉴 · 点亮 3 款');
  assert.equal((await ok(read, 'bob')).milestones.some(item => item.claimed), false);
});

test('图鉴奖励沿用积分到期与抵扣欠分规则', async () => {
  const { ok, rows } = fixture([order('one', ['a', 'b', 'c'])], [{
    _id: 'alice', _openid: 'alice', scores: 10, scoreLots: [{ amount: 10, expiresAt: now }], scoreDebt: 30
  }]);
  assert.equal((await ok(claim)).scores, 70);
  assert.deepEqual(rows('users')[0].scoreLots, [{ amount: 70, expiresAt: now + 365 * 86400000 }]);
  assert.equal(rows('users')[0].scoreDebt, 0);
  assert.deepEqual(rows('scores_log').map(row => row.scoresChange), [-10, 70]);
  assert.equal(rows('scores_log')[1].awarded, 100);
});

test('同档并发只入账一次，退款后保留领取记录，再次点亮不能重领', async () => {
  const { ok, rows } = fixture([order('one', ['a', 'b', 'c']), order('two', ['a'])]);
  const attempts = await Promise.all([ok(claim), ok({ ...claim, requestId: 'parallel-002' })]);
  assert.deepEqual(attempts.map(row => row.awarded).sort((a, b) => a - b), [0, 100]);
  rows('orders')[0].refundStatus = 'REQUESTED';
  const after = await ok(read);
  assert.deepEqual(after.goodsIds, ['a']);
  assert.equal(after.milestones[0].claimed, true);
  assert.equal(after.scores, 100);
  rows('orders')[0].refundStatus = 'REJECTED';
  assert.equal((await ok(read)).goodsIds.length, 3);
  assert.equal((await ok({ ...claim, requestId: 'parallel-003' })).awarded, 0);
  Object.assign(rows('orders')[0], { status: 'REFUNDED', refundStatus: 'SUCCEEDED' });
  assert.deepEqual((await ok(read)).goodsIds, ['a']);
  rows('orders').push(order('rebuy', ['b', 'c'], { paymentMode: 'production' }));
  assert.deepEqual((await ok(read)).goodsIds, ['a', 'b', 'c']);
  assert.equal((await ok({ ...claim, requestId: 'after-rebuy' })).awarded, 0);
  assert.equal(rows('scores_log').length, 1);
});

test('领取前再次核对退款状态，事务失败不留余额或领取记录', async () => {
  const { db, rows, request } = fixture([order('a', ['a', 'b', 'c'])]);
  const start = db.startTransaction;
  db.startTransaction = () => {
    rows('orders')[0].refundStatus = 'PROCESSING';
    return start();
  };
  assert.equal((await request(claim)).code, 'COLLECTION_NOT_READY');
  rows('orders')[0].refundStatus = 'REJECTED';
  db.startTransaction = async () => ({ ...await start(), async commit() { throw new Error('abort'); } });
  assert.equal((await request(claim)).code, 'CLUB_FAILED');
  for (const table of ['users', 'scores_log', 'idempotency_records']) assert.equal(rows(table).length, 0);
});

test('图鉴兼容历史订单，明确标记的测试支付和未知支付模式不能凑数领奖', async () => {
  const { ok, request, rows } = fixture([
    order('old', ['a']),
    order('paid', ['b'], { paymentMode: 'production' }),
    order('demo', ['c'], { paymentMode: 'test', status: 'FINISHED' }),
    order('other', ['d'], { paymentMode: 'unknown' })
  ]);
  assert.deepEqual((await ok(read)).goodsIds, ['a', 'b']);
  assert.equal((await request(claim)).code, 'COLLECTION_NOT_READY');
  assert.equal(rows('scores_log').length, 0);
});
