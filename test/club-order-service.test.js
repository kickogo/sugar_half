'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const { createDb } = require('./helpers/club-db');
const bundle = require('../scripts/build-club').assemble().get('mp_orderService');

// 只替换 RPC 传输，保留候选包中的 mini-sdk、mini-runtime、mini-pg 以及事务重放。
function localRpc(db, batches) {
  function filter([op, field, value]) {
    if (op === 'and' || op === 'or') {
      assert.ok(field.length > 0, 'PostgreSQL 不接受空筛选条件');
      return db.command[op](field.map(filter));
    }
    assert.ok(['eq', 'lt', 'lte', 'gt', 'in'].includes(op));
    return {[field]: op === 'eq' ? value : db.command[op](value)};
  }
  async function perform(tx, op) {
    const table = tx.collection(op.table.slice(3));
    if (op.action === 'add') return (await table.add({data:{_id:op.id, ...op.body}}))._id;
    if (op.action === 'set') return (await table.doc(op.id).set({data:op.body}))._id;
    let query = op.where ? table.where(filter(op.where)) : table;
    if (op.action === 'get') {
      for (const [key, direction] of op.order || []) query = query.orderBy(key, direction);
      return (await query.limit(op.size || 1000).get()).data;
    }
    assert.ok(op.where);
    if (op.action === 'remove') return (await query.remove()).stats.removed;
    assert.equal(op.action, 'update');
    const data = {...op.body};
    for (const [key, amount] of Object.entries(op.inc)) data[key] = db.command.inc(amount);
    return (await query.update({data})).stats.updated;
  }
  return async batch => {
    const json = JSON.stringify(batch);
    const {ops, expected, preview} = JSON.parse(json);
    assert.ok(ops.length > 0 && ops.length <= 128 && Buffer.byteLength(json) <= 2097152);
    batches.push({ops, preview});
    const tx = await db.startTransaction();
    const rows = [];
    for (const op of ops) {
      const value = await perform(tx, op);
      if (rows.length < expected.length) assert.deepEqual(value, expected[rows.length]);
      rows.push(value);
    }
    if (preview) await tx.rollback();
    else await tx.commit();
    return rows;
  };
}

// 执行候选包内的完整入口与支付、退款适配器。每个用例有独立的测试开关和身份。
function fixture(useAdapter = false) {
  const spec = Object.fromEntries(['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'].map(k => [k, '默认']));
  const specConfig = Object.fromEntries(Object.keys(spec).map(k => [k, ['默认']]));
  const db = createDb({
    users: [{_id:'m', _openid:'owner', growth:30, scores:5, balanceCents:600, memberStatus:'ACTIVE'}],
    benefits: [{_id:'discount', _openid:'owner', clubVersion:1, status:'ACTIVE', source:'offer',
      itemSnapshot:{kind:'coupon', faceValue:10, minSpendCents:5000}, expiresAt:Date.now() + 86400000}],
    goods: [{_id:'cake', name:'测试蛋糕', status:1, priceCents:10000, specConfig}],
    cart: [{_id:'basket', _openid:'owner', goodsId:'cake', spec, quantity:1}],
    roles: [{_id:'role', _openid:'staff', role:'admin'}]
  });
  const env = { MP_CLUB_ENABLED:'true', FEATURE_PAYMENT_ENABLED:'true', WECHAT_PAY_MODE:'test',
    FEATURE_STAFF_ENABLED:'true', FEATURE_REFUND_ENABLED:'true', WECHAT_REFUND_MODE:'test', ROUTE_ADAPTER:'test' };
  let identity;
  const batches = [];
  const sdk = {
    init() {}, protect: fn => fn, database: () => db,
    getWXContext: () => ({ OPENID:identity, ENV:load('mini-cloud.js').env, APPID:load('mini-cloud.js').appId })
  };
  const loaded = new Map(useAdapter ? [] : [['mini-sdk.js', sdk]]);
  function load(file) {
    if (loaded.has(file)) return loaded.get(file);
    const module = {exports:{}};
    const local = id => id === 'wx-server-sdk' ? sdk :
      id.startsWith('.') ? load(path.posix.join(path.posix.dirname(file), id + '.js')) : require(id);
    const run = vm.compileFunction(bundle.get(file), ['module', 'exports', 'require', 'process', 'console'], {filename:file});
    run(module, module.exports, local, {env}, {log() {}, error() {}});
    loaded.set(file, module.exports);
    return module.exports;
  }
  if (useAdapter) load('mini-pg.js').transport = () => localRpc(db, batches);
  const { main } = load('index.js');
  function request(action, event = {}, user = 'owner') {
    identity = user;
    return main({action, ...event});
  }
  async function ok(...args) {
    const response = await request(...args);
    assert.equal(response.success, true, JSON.stringify(response));
    return response.data;
  }
  const row = table => db.rows(table)[0];
  const selection = {benefitId:'discount', useBalance:true};
  const cart = {cartItemIds:['basket'], fulfillmentType:'STORE_PICKUP', club:selection};
  const create = { ...cart, requestId:'order_request_1', scheduleSlot:load('core.js').generateSlots(Date.now())[1],
    club:{ ...selection, expectedTotalCents:8000 } };
  async function pay() {
    const {order} = await ok('create', create);
    const {attemptId} = await ok('payment.create', {orderId:order._id, requestId:'payment_request_1'});
    await ok('payment.query', {attemptId});
    return order._id;
  }
  async function review(orderId, decision) {
    const event = {orderId, requestId:'request_refund_1'};
    const {refund} = await ok('refund.request', event);
    assert.equal((await ok('refund.request', event)).idempotentReplay, true);
    const reviewEvent = {refundId:refund.refundId, decision, reason:'门店审核', expectedVersion:1, requestId:'review_refund_1'};
    await ok('refund.review', reviewEvent, 'staff');
    assert.equal((await ok('refund.review', reviewEvent, 'staff')).idempotentReplay, true);
    return {refundId:refund.refundId};
  }
  return {db, env, row, cart, create, request, ok, pay, review, batches};
}

test('试算只读，服务端核定商品、配送、折扣、券和余额', async () => {
  const {db, row, ok, cart} = fixture();
  assert.equal((await ok('getConfig')).capabilities.clubEnabled, true);
  const price = await ok('club.quote', {...cart, subtotalCents:1, club:{...cart.club, level:5, couponCents:5000}});
  assert.deepEqual(price, {level:2, subtotalCents:10000, discountCents:400, couponCents:1000, deliveryFeeCents:0,
    balanceUsedCents:600, totalPriceCents:8000, rateTenths:12, earnedScores:96, earnedGrowth:8});
  const address = {name:'测试', phone:'13800000000', province:'测试省', city:'测试市', district:'测试区', detail:'测试路1号'};
  const delivery = await ok('club.quote', {...cart, address, fulfillmentType:'DELIVERY', deliveryFeeCents:0});
  assert.ok(delivery.deliveryFeeCents > 0);
  assert.equal(delivery.totalPriceCents, 8000 + delivery.deliveryFeeCents);
  assert.equal(row('users').balanceCents, 600);
  assert.equal(row('benefits').status, 'ACTIVE');
  assert.equal(db.rows('orders').length, 0);
  assert.equal(db.rows('cart').length, 1);
});

test('拒绝跨账号结算、无效券、过期券、未达门槛与过期报价，保留购物车和会员资产', async () => {
  const {row, request, cart, create} = fixture();
  assert.equal((await request('club.quote', cart, 'other')).code, 'FORBIDDEN');
  const benefit = structuredClone(row('benefits'));
  for (const change of [{_openid:'other'}, {expiresAt:1}, {source:'legacy'}, {status:'USED'}, {clubVersion:0},
    {itemSnapshot:{...benefit.itemSnapshot, minSpendCents:10000}}]) {
    Object.assign(row('benefits'), benefit, change);
    assert.equal((await request('create', create)).code, 'CLUB_COUPON_UNAVAILABLE');
  }
  Object.assign(row('benefits'), benefit);
  row('goods').priceCents++;
  assert.equal((await request('create', create)).code, 'CLUB_PRICE_CHANGED');
  assert.equal(row('users').balanceCents, 600);
  assert.equal(row('benefits').status, 'ACTIVE');
  assert.equal(row('cart')._id, 'basket');
});

test('同一请求并发下单只锁一次，重复取消只退一次，详情隐藏支付内部标识', async () => {
  const {db, row, ok, create, env} = fixture();
  const orders = await Promise.all([ok('create', create), ok('create', create)]);
  assert.equal(db.rows('orders').length, 1);
  assert.equal(orders.filter(item => item.idempotentReplay).length, 1);
  const orderId = orders[0].order._id;
  assert.equal(row('benefits').lockedOrderId, orderId);
  assert.equal(row('users').balanceCents, 0);
  assert.equal(row('orders').totalPriceCents, 8000);
  assert.equal(row('orders').club.discountCents, 400);
  await ok('payment.create', {orderId, requestId:'request_payment_1'});
  const detail = await ok('detail', {orderId});
  assert.equal(detail.order.paymentAttemptId, undefined);
  assert.equal(detail.order._openid, undefined);
  env.MP_CLUB_ENABLED = 'false';
  const cancel = {orderId, orderAction:'cancel', eventId:'cancel_request_1'};
  await ok('operate', cancel);
  assert.equal((await ok('operate', cancel)).idempotentReplay, true);
  assert.equal(row('users').balanceCents, 600);
  assert.equal(row('benefits').status, 'ACTIVE');
});

test('到期取消释放礼品余额，已过期券不再激活', async () => {
  const {row, ok, create} = fixture();
  const {order} = await ok('create', create);
  row('orders').expiresAt = Date.now() - 1000;
  row('benefits').expiresAt = 1;
  assert.equal((await ok('detail', {orderId:order._id})).order.status, 'CANCELLED');
  assert.equal(row('benefits').status, 'EXPIRED');
  assert.equal(row('users').balanceCents, 600);
});

test('新客可试算，无写入，下单和支付共用同一个会员账户', async () => {
  const {db, row, ok, cart, create, pay} = fixture();
  db.rows('users').length = 0;
  const club = {benefitId:null, useBalance:false};
  const price = await ok('club.quote', {...cart, club});
  assert.equal(db.rows('users').length, 0);
  assert.equal(price.totalPriceCents, 10000);
  create.club = {...club, expectedTotalCents:price.totalPriceCents};
  await pay();
  assert.equal(db.rows('users').length, 1);
  assert.equal(row('users').scores, 100);
  assert.equal(row('users').growth, 10);
});

test('停用或过期账户不可扣减会员资产，保留原价购买', async () => {
  for (const status of ['SUSPENDED', 'EXPIRED']) {
    const {row, request, create, pay} = fixture();
    row('users').memberStatus = status;
    assert.equal((await request('create', create)).code, 'CLUB_MEMBER_INACTIVE');
    create.club = {benefitId:'', useBalance:false, expectedTotalCents:10000};
    await pay();
    assert.equal(row('users').scores, 5);
    assert.equal(row('users').growth, 30);
    assert.equal(row('users').balanceCents, 600);
  }
});

test('支付待确认不赠分，成功仅赠一次，退款驳回按原批次解冻', async () => {
  const {db, env, row, ok, create, review, request} = fixture();
  const {order} = await ok('create', create);
  const attempt = await ok('payment.create', {orderId:order._id, requestId:'request_payment_1'});
  assert.equal((await ok('payment.create', {orderId:order._id, requestId:'request_payment_2'})).attemptId, attempt.attemptId);
  const query = {attemptId:attempt.attemptId};
  assert.equal((await request('payment.query', query, 'other')).code, 'PAYMENT_NOT_FOUND');
  env.TEST_PAYMENT_QUERY_STATE = 'NOTPAY';
  await ok('payment.query', query);
  assert.equal(row('benefits').status, 'LOCKED');
  assert.equal(row('users').scores, 5);
  assert.equal(row('users').growth, 30);
  env.TEST_PAYMENT_QUERY_STATE = 'SUCCESS';
  await ok('payment.query', query);
  await ok('payment.query', query);
  assert.equal(row('benefits').status, 'USED');
  assert.equal(row('users').scores, 101);
  assert.equal(row('users').growth, 38);
  const lots = structuredClone(row('users').scoreLots);
  assert.equal(lots[0].expiresAt, row('orders').paidAt + 365 * 86400000);
  await review(order._id, 'reject');
  assert.deepEqual(row('users').scoreLots, lots);
  assert.equal(row('users').scores, 101);
  assert.equal(row('users').balanceCents, 0);
  assert.equal(row('benefits').status, 'USED');
  assert.equal(db.rows('score_ledgers').length, 1);
  assert.deepEqual(db.rows('scores_log').map(x => x.type), ['award','freeze','unfreeze']);
});

test('整单退款确认后退还余额与有效福利券，回退成长与赠分，重复通知幂等', async () => {
  const {db, row, ok, env, pay, review} = fixture();
  const orderId = await pay();
  env.MP_CLUB_ENABLED = 'false';
  const query = await review(orderId, 'approve');
  assert.equal(row('users').scores, 5);
  assert.equal(row('users').frozenLots[0].amount, 96);
  assert.equal(row('users').balanceCents, 0);
  assert.equal(row('benefits').status, 'USED');
  await ok('refund.query', query, 'staff');
  await ok('refund.query', query, 'staff');
  assert.equal(row('orders').refundStatus, 'SUCCEEDED');
  assert.deepEqual(row('users').frozenLots, []);
  assert.equal(row('users').scores, 5);
  assert.equal(row('users').growth, 30);
  assert.equal(row('users').balanceCents, 600);
  assert.equal(row('benefits').status, 'ACTIVE');
  assert.deepEqual(db.rows('score_ledgers').map(x => x.delta), [96,-96]);
});

test('活动券订单退款时扣回赠分，已花费后不足部分记欠分', async () => {
  const {db, row, ok, pay, review} = fixture();
  const orderId = await pay();
  assert.equal(row('orders').club.earnedScores, 96);
  row('users').scores = 5;
  row('users').scoreLots = [];
  const query = await review(orderId, 'approve');
  await ok('refund.query', query, 'staff');
  assert.equal(row('users').scoreDebt, 91);
  assert.equal(row('benefits').status, 'ACTIVE');
  assert.equal(row('users').scores, 0);
  assert.deepEqual(db.rows('score_ledgers').map(x => x.delta), [96,-96]);
});

test('积分兑换券加现金支付只累计成长值，退款时不退券也不退兑换积分', async () => {
  const {db, row, ok, cart, pay, review} = fixture();
  row('benefits').source = 'redeem';
  const quote = await ok('club.quote', cart);
  assert.equal(quote.earnedScores, 0);
  assert.equal(quote.earnedGrowth, 8);
  const orderId = await pay();
  assert.equal(row('orders').club.earnedScores, 0);
  assert.equal(row('users').scores, 5);
  assert.equal(row('users').growth, 38);
  const query = await review(orderId, 'approve');
  assert.equal(row('refunds').frozenScores, 0);
  await ok('refund.query', query, 'staff');
  assert.equal(row('users').scores, 5);
  assert.equal(row('users').growth, 30);
  assert.equal(row('benefits').status, 'USED');
  assert.equal(db.rows('scores_log').length, 0);
});

test('支付金额与原订单不一致转人工核查，不发放权益', async () => {
  const {db, row, ok, create, request} = fixture();
  const {order} = await ok('create', create);
  const {attemptId} = await ok('payment.create', {orderId:order._id, requestId:'payment_request_1'});
  row('payment_attempts').amountCents = 1;
  assert.equal((await request('payment.query', {attemptId})).code, 'PAYMENT_REQUIRES_REVIEW');
  assert.equal(row('benefits').status, 'LOCKED');
  assert.equal(row('users').scores, 5);
  assert.equal(db.rows('score_ledgers').length, 0);
  assert.equal(row('orders').status, 'PENDING_PAY');
});

test('退款权益绑定异常时事务整体回滚，修正后可安全重试', async () => {
  const {db, row, ok, pay, review, request} = fixture();
  const orderId = await pay();
  const query = await review(orderId, 'approve');
  row('benefits').usedOrderId = 'different-order';
  assert.equal((await request('refund.query', query, 'staff')).code, 'CLUB_DATA_INVALID');
  assert.equal(row('orders').refundStatus, 'PROCESSING');
  assert.equal(row('users').frozenLots[0].amount, 96);
  assert.equal(row('users').growth, 38);
  assert.equal(row('users').balanceCents, 0);
  assert.equal(db.rows('score_ledgers').length, 1);
  row('benefits').usedOrderId = orderId;
  await ok('refund.query', query, 'staff');
  assert.equal(row('orders').refundStatus, 'SUCCEEDED');
});

test('仅剩一分钱实付时不赠分，退款仍恢复礼品余额，已过期的福利券不可再使用', async () => {
  const {row, ok, pay, review, create} = fixture();
  row('users').balanceCents = 10000;
  create.club.expectedTotalCents = 1;
  const orderId = await pay();
  assert.equal(row('users').balanceCents, 1401);
  assert.equal(row('users').scores, 5);
  assert.equal(row('users').growth, 30);
  const query = await review(orderId, 'approve');
  row('benefits').expiresAt = Date.now() - 1000;
  await ok('refund.query', query, 'staff');
  assert.equal(row('users').balanceCents, 10000);
  assert.equal(row('benefits').status, 'USED');
});

test('旧订单赠分退款与新批次共存，扣减同步至可用分和对应批次', async () => {
  const {db, row, ok, env, create, pay, review} = fixture();
  env.MP_CLUB_ENABLED = 'false';
  delete create.club;
  const orderId = await pay();
  env.MP_CLUB_ENABLED = 'true';
  db.rows('score_ledgers').push({_id:'old', _openid:'owner', sourceId:orderId, sourceType:'order_award', delta:3});
  row('users').scoreLots = [{amount:5, expiresAt:Date.now() + 100000}];
  const query = await review(orderId, 'approve');
  await ok('refund.query', query, 'staff');
  assert.equal(row('users').scores, 2);
  assert.equal(row('users').scoreLots[0].amount, 2);
});

test('关闭会员结算仍处理旧单，价格及支付流程兼容', async () => {
  const {db, row, ok, env, request, cart, create, pay, review} = fixture();
  env.MP_CLUB_ENABLED = 'false';
  assert.equal((await ok('getConfig')).capabilities.clubEnabled, false);
  assert.equal((await request('club.quote', cart)).code, 'CLUB_DISABLED');
  assert.equal((await request('create', create)).code, 'CLUB_DISABLED');
  delete create.club;
  const orderId = await pay();
  assert.equal(row('orders').totalPriceCents, 10000);
  assert.equal(row('orders').club, undefined);
  const query = await review(orderId, 'approve');
  await ok('refund.query', query, 'staff');
  assert.equal(row('users').scores, 5);
  assert.equal(row('users').balanceCents, 600);
  assert.equal(db.rows('score_ledgers').length, 0);
});

test('PG 适配器按批次结算 20 行，保留未选商品，经支付和退款重放事务', async () => {
  const {db, row, ok, cart, create, pay, review, batches} = fixture(true);
  for (let i = 1; i < 20; i++) {
    db.rows('cart').push({...row('cart'), _id:'selected-' + i, goodsId:'cake-' + i});
    db.rows('goods').push({...row('goods'), _id:'cake-' + i});
    cart.cartItemIds.unshift('selected-' + i);
  }
  db.rows('cart').push({...row('cart'), _id:'unselected'});
  const price = await ok('club.quote', cart);
  assert.equal(price.totalPriceCents, 190400);
  assert.equal(row('benefits').status, 'ACTIVE');
  create.club.expectedTotalCents = price.totalPriceCents;
  const orderId = await pay();
  const creation = batches.find(x => !x.preview && x.ops.some(op => op.table === 'mp_orders' && op.action === 'set'));
  assert.ok(creation.ops.length <= 12);
  assert.equal(db.rows('cart').length, 1);
  assert.equal(row('cart')._id, 'unselected');
  assert.equal(row('orders').items[0].goodsId, 'cake-19');
  assert.ok(db.rows('goods').every(item => item.buyCount === 1));
  assert.equal((await ok('staff.orderList', {}, 'staff')).orders.length, 1);
  const query = await review(orderId, 'approve');
  assert.equal((await ok('refund.staffList', {}, 'staff')).refunds[0].status, 'PROCESSING');
  await ok('refund.query', query, 'staff');
  assert.equal(row('orders').refundStatus, 'SUCCEEDED');
  assert.equal(row('users').scores, 5);
  assert.equal(row('users').growth, 30);
  assert.equal(row('users').balanceCents, 600);
});

test('PG 适配器按账号和游标查询历史，兼容无 expiresAt 的旧单，释放到期会员订单', async () => {
  const {db, row, ok, create} = fixture(true);
  const {order} = await ok('create', create);
  row('orders').expiresAt = Date.now() - 1;
  const old = {_id:'legacy', _openid:'owner', status:'PENDING_PAY', createdAt:Date.now() - 3600000, totalPrice:30};
  db.rows('orders').push(old, {...old, _id:'other-order', _openid:'other'});
  const first = await ok('list', {pageSize:1});
  assert.equal(first.orders[0]._id, order._id);
  assert.equal(first.orders[0].status, 'CANCELLED');
  const last = await ok('list', {pageSize:1, cursor:first.nextCursor});
  assert.equal(last.orders[0]._id, 'legacy');
  assert.equal(last.orders[0].status, 'CANCELLED');
  assert.equal(last.orders[0].totalPriceCents, 3000);
  assert.equal(last.hasMore, false);
  assert.equal(row('users').balanceCents, 600);
  assert.equal(row('benefits').status, 'ACTIVE');
});

test('旧订单错误关联他人退款时拒绝返回退款详情', async () => {
  const {db, row, request, pay} = fixture(true);
  const orderId = await pay();
  row('orders').refundId = 'broken-link';
  db.rows('refunds').push({_id:'broken-link', _openid:'other', orderId:'another-order', status:'REQUESTED'});
  assert.equal((await request('refund.detail', {orderId})).code, 'REFUND_STATE_CONFLICT');
  assert.equal((await request('detail', {orderId})).code, 'REFUND_STATE_CONFLICT');
});
test('加价购由服务端读取活动商品并纳入试算，拒绝客户端改价', async () => {
  const {db, row, ok, request, cart} = fixture();
  db.rows('goods').push({
    _id:'cookie', name:'加价购曲奇', status:1, priceCents:3000, addonEnabled:true, addonPriceCents:1000,
    specConfig:row('goods').specConfig
  });
  const addons = await ok('club.addons');
  assert.equal(addons.maxPerOrder, 1);
  assert.equal(addons.items[0].goodsId, 'cookie');
  const quote = await ok('club.quote', {
    ...cart,
    addon:{goodsId:'cookie', spec:row('cart').spec, quantity:1}
  });
  assert.equal(quote.subtotalCents, 11000);
  assert.equal(quote.totalPriceCents, 8960);
  assert.equal((await request('club.quote', {
    ...cart,
    addon:{goodsId:'cookie', spec:row('cart').spec, quantity:1, addonPriceCents:1}
  })).code, 'ADDON_SELECTION_INVALID');
});
