'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const path = require('node:path');
const { createFakeCloud, requireWithCloud } = require('../../../test/support/fakeCloud');
const { generateSlots, orderDocumentId } = require('../core');

process.env.WECHAT_PAY_MODE = 'test';
process.env.FEATURE_PAYMENT_ENABLED = 'true';

const validSpec = {
  size: '6寸', filling: '草莓', card: '不需要', candle: '无需蜡烛',
  mention: '不需要', packaging: '礼盒', cream: '无需增量'
};
const specConfig = {
  size: [{ name: '6寸', price: 0 }], filling: ['草莓'], card: ['不需要'], candle: ['无需蜡烛'],
  mention: ['不需要'], packaging: [{ name: '礼盒', price: 0 }], cream: [{ name: '无需增量', price: 0 }]
};

function serviceFixture(openid = 'owner-a', storeConfig = null) {
  const identity = { openid };
  const cloud = createFakeCloud({
    goods: [{ _id: 'goods-1', name: '可信蛋糕', priceCents: 10000, status: 1, buyCount: 0, specConfig }],
    cart: [{ _id: 'cart-1', _openid: openid, goodsId: 'goods-1', spec: validSpec, quantity: 2 }],
    orders: [], order_notifications: [], payment_attempts: [],
    store_configs: storeConfig ? [{ _id: 'primary', ...storeConfig }] : []
  }, identity);
  return {
    cloud,
    identity,
    service: requireWithCloud(path.resolve(__dirname, '../index.js'), cloud)
  };
}

function checkoutEvent(overrides = {}) {
  return {
    action: 'create',
    requestId: 'checkout_request_1234',
    cartItemIds: ['cart-1'],
    fulfillmentType: 'DELIVERY',
    scheduleSlot: { id: generateSlots(Date.now())[0].id },
    address: {
      name: '张三', phone: '13800138000', province: '江苏省', city: '苏州市',
      district: '吴中区', street: '木渎镇', detail: '花样城 101'
    },
    ...overrides
  };
}

test('saved store configuration does not revive disabled coordinates from legacy environment values', () => {
  const previousLatitude = process.env.STORE_LATITUDE;
  const previousLongitude = process.env.STORE_LONGITUDE;
  process.env.STORE_LATITUDE = '31.2';
  process.env.STORE_LONGITUDE = '120.5';
  try {
    const { service } = serviceFixture();
    assert.equal(service._test.getStoreSnapshot({ name: '门店', address: '地址', phone: '', timezone: 'Asia/Shanghai', version: 1, coordinates: null }).coordinates, null);
    assert.deepEqual(service._test.getStoreSnapshot({ name: '旧门店', address: '旧地址', phone: '', timezone: 'Asia/Shanghai', version: 0, coordinates: null }).coordinates,
      { latitude: 31.2, longitude: 120.5 });
  } finally {
    if (previousLatitude === undefined) delete process.env.STORE_LATITUDE; else process.env.STORE_LATITUDE = previousLatitude;
    if (previousLongitude === undefined) delete process.env.STORE_LONGITUDE; else process.env.STORE_LONGITUDE = previousLongitude;
  }
});

test('a committed requestId replays before validating volatile checkout inputs', async () => {
  const owner = 'owner-from-context';
  const requestId = 'checkout_replay_1234';
  const orderId = orderDocumentId(owner, requestId);
  const persisted = {
    _id: orderId,
    _openid: owner,
    requestId,
    status: 'PENDING_PAY',
    fulfillmentType: 'STORE_PICKUP',
    items: [],
    subtotalCents: 0,
    deliveryFeeCents: 0,
    totalPriceCents: 0,
    expiresAt: Date.now() + 60_000,
    createdAt: Date.now(),
    statusHistory: []
  };
  let transactionStarted = false;
  const fakeDb = {
    command: { inc: value => value, lte: value => value },
    collection: name => ({
      doc: id => ({ get: async () => ({ data: name === 'orders' && id === orderId ? persisted : null }) })
    }),
    startTransaction: async () => { transactionStarted = true; throw new Error('must not start transaction for replay'); }
  };
  const fakeCloud = {
    DYNAMIC_CURRENT_ENV: 'test',
    init() {},
    database: () => fakeDb,
    getWXContext: () => ({ OPENID: owner })
  };
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (request === 'wx-server-sdk') return fakeCloud;
    return originalLoad.call(this, request, parent, isMain);
  };
  let service;
  delete require.cache[require.resolve('../index')];
  try { service = require('../index'); } finally { Module._load = originalLoad; }

  const result = await service._test.createOrder({ requestId }, owner);
  assert.equal(result.idempotentReplay, true);
  assert.equal(result.order._id, orderId);
  assert.equal(result.order._openid, undefined);
  assert.equal(transactionStarted, false);
});

test('create reprices on the server, ignores forged identity and is concurrency-idempotent', async () => {
  const previous = process.env.TEST_ROUTE_DISTANCE_METERS;
  process.env.TEST_ROUTE_DISTANCE_METERS = '1001';
  try {
    const { cloud, service } = serviceFixture();
    const event = checkoutEvent({
      openid: 'owner-b', subtotalCents: 1, deliveryFeeCents: 1, totalPriceCents: 2,
      route: { distanceMeters: 1, deliveryFeeCents: 1 }
    });
    const results = await Promise.all([service.main(event), service.main(event)]);
    assert.equal(results.every(result => result.success), true);
    assert.equal(new Set(results.map(result => result.data.order._id)).size, 1);
    assert.equal(results.filter(result => result.data.idempotentReplay).length, 1);

    const [stored] = cloud._database.dump('orders');
    assert.equal(stored._openid, 'owner-a');
    assert.equal(stored.subtotalCents, 20000);
    assert.equal(stored.deliveryFeeCents, 600);
    assert.equal(stored.totalPriceCents, 20600);
    assert.equal(stored.routeSnapshot.distanceMeters, 1001);
    assert.equal(cloud._database.dump('orders').length, 1);
    assert.equal(cloud._database.dump('cart').length, 0);
    assert.equal(cloud._database.dump('order_notifications').length, 1);
  } finally {
    if (previous === undefined) delete process.env.TEST_ROUTE_DISTANCE_METERS;
    else process.env.TEST_ROUTE_DISTANCE_METERS = previous;
  }
});

test('create refuses a stale or omitted store config version after settings change', async () => {
  const { service } = serviceFixture('owner-a', {
    version: 2,
    pickupEnabled: true,
    deliveryEnabled: false,
    minAdvanceHours: 24,
    businessHours: { open: '09:00', close: '21:00' }
  });
  const event = checkoutEvent({ fulfillmentType: 'STORE_PICKUP', address: undefined });
  const omitted = await service.main(event);
  assert.equal(omitted.success, false);
  assert.equal(omitted.code, 'STORE_CONFIG_CHANGED');
  const stale = await service.main({ ...event, storeConfigVersion: 1 });
  assert.equal(stale.success, false);
  assert.equal(stale.code, 'STORE_CONFIG_CHANGED');
});

test('ownership and payment attempt idempotency protect reads and side effects', async () => {
  const { cloud, identity, service } = serviceFixture();
  const created = await service.main(checkoutEvent({ fulfillmentType: 'STORE_PICKUP', address: undefined }));
  assert.equal(created.success, true);
  const orderId = created.data.order._id;

  identity.openid = 'owner-b';
  const forbidden = await service.main({ action: 'detail', orderId, openid: 'owner-a' });
  assert.equal(forbidden.success, false);
  assert.equal(forbidden.code, 'FORBIDDEN');

  identity.openid = 'owner-a';
  const directPay = await service.main({ action: 'operate', orderId, orderAction: 'pay', eventId: 'direct_pay_1234' });
  assert.equal(directPay.success, false);
  assert.equal(directPay.code, 'FORBIDDEN_ACTION');
  const payment = { action: 'payment.create', orderId, requestId: 'payment_attempt_1234' };
  const starts = await Promise.all([service.main(payment), service.main(payment)]);
  assert.equal(starts.every(result => result.success), true);
  const attemptId = starts[0].data.attemptId;
  const confirmation = await service.main({ action: 'payment.query', orderId, attemptId });
  assert.equal(confirmation.success, true);
  assert.equal(confirmation.data.state, 'CONFIRMED');
  const replay = await service.main({ action: 'payment.query', orderId, attemptId });
  assert.equal(replay.success, true);
  assert.equal(replay.data.state, 'CONFIRMED');
  assert.equal(cloud._database.dump('goods')[0].buyCount, 2);
  assert.equal(cloud._database.dump('payment_attempts').length, 1);
  assert.equal(cloud._database.dump('order_notifications').length, 2);
  assert.equal(cloud._database.dump('orders')[0].statusHistory.length, 2);

  const invalidCancel = await service.main({ action: 'operate', orderId, orderAction: 'cancel', eventId: 'cancel_attempt_1234' });
  assert.equal(invalidCancel.success, false);
  assert.equal(invalidCancel.code, 'INVALID_ORDER_TRANSITION');
});

test('refund routes preserve the order state and pause fulfillment advancement', async () => {
  const previousMode = process.env.WECHAT_REFUND_MODE;
  const previousEnabled = process.env.FEATURE_REFUND_ENABLED;
  const previousDays = process.env.REFUND_AFTER_SALES_DAYS;
  const previousAdminMode = process.env.ORDER_ADMIN_TEST_MODE;
  process.env.WECHAT_REFUND_MODE = 'test';
  process.env.FEATURE_REFUND_ENABLED = 'true';
  process.env.REFUND_AFTER_SALES_DAYS = '7';
  process.env.ORDER_ADMIN_TEST_MODE = 'enabled';
  try {
    const { cloud, service } = serviceFixture();
    const created = await service.main(checkoutEvent({ fulfillmentType: 'STORE_PICKUP', address: undefined }));
    const orderId = created.data.order._id;
    const payment = await service.main({
      action: 'payment.create', orderId, requestId: 'refund_route_payment_1234'
    });
    await service.main({ action: 'payment.query', orderId, attemptId: payment.data.attemptId });

    const requested = await service.main({
      action: 'refund.request', orderId, requestId: 'refund_route_request_1234', reason: '不再需要'
    });
    assert.equal(requested.success, true);
    assert.equal(requested.data.refund.status, 'REQUESTED');
    const stored = cloud._database.dump('orders')[0];
    assert.equal(stored.status, 'PAID');
    assert.equal(stored.refundStatus, 'REQUESTED');
    assert.equal(stored.fulfillmentPaused, true);

    const detail = await service.main({ action: 'detail', orderId });
    assert.equal(detail.success, true);
    assert.equal(detail.data.refund.status, 'REQUESTED');
    assert.equal(detail.data.order.allowedActions.includes('requestRefund'), false);

    const advance = await service.main({
      action: 'operate', orderId, orderAction: 'advance', eventId: 'refund_route_advance_1234'
    });
    assert.equal(advance.success, false);
    assert.equal(advance.code, 'REFUND_STATE_CONFLICT');
    assert.equal(cloud._database.dump('orders')[0].status, 'PAID');

    const legacy = await service.main({
      action: 'operate', orderId, orderAction: 'requestRefund', eventId: 'refund_route_legacy_1234'
    });
    assert.equal(legacy.success, false);
    assert.equal(legacy.code, 'FORBIDDEN_ACTION');
  } finally {
    if (previousMode === undefined) delete process.env.WECHAT_REFUND_MODE;
    else process.env.WECHAT_REFUND_MODE = previousMode;
    if (previousEnabled === undefined) delete process.env.FEATURE_REFUND_ENABLED;
    else process.env.FEATURE_REFUND_ENABLED = previousEnabled;
    if (previousDays === undefined) delete process.env.REFUND_AFTER_SALES_DAYS;
    else process.env.REFUND_AFTER_SALES_DAYS = previousDays;
    if (previousAdminMode === undefined) delete process.env.ORDER_ADMIN_TEST_MODE;
    else process.env.ORDER_ADMIN_TEST_MODE = previousAdminMode;
  }
});

test('expired payment is refused and production route failure does not block pickup', async () => {
  const previousAdapter = process.env.ROUTE_ADAPTER;
  const previousKey = process.env.TENCENT_MAP_KEY;
  process.env.ROUTE_ADAPTER = 'tencent';
  delete process.env.TENCENT_MAP_KEY;
  try {
    const { cloud, service } = serviceFixture();
    const quote = await service.main({ action: 'quote', address: checkoutEvent().address });
    assert.equal(quote.success, false);
    assert.equal(quote.code, 'ROUTE_UNAVAILABLE');

    const created = await service.main(checkoutEvent({ fulfillmentType: 'STORE_PICKUP', address: undefined }));
    assert.equal(created.success, true);
    const orderId = created.data.order._id;
    await cloud._database.collection('orders').doc(orderId).update({ data: { expiresAt: Date.now() - 1 } });
    const payment = await service.main({ action: 'payment.create', orderId, requestId: 'late_payment_1234' });
    assert.equal(payment.success, false);
    assert.equal(payment.code, 'ORDER_EXPIRED');
    assert.equal(cloud._database.dump('orders')[0].status, 'CANCELLED');
    assert.equal(cloud._database.dump('goods')[0].buyCount, 0);
    assert.equal(cloud._database.dump('payment_attempts').length, 0);
    assert.equal(cloud._database.dump('order_notifications').length, 2);
  } finally {
    if (previousAdapter === undefined) delete process.env.ROUTE_ADAPTER;
    else process.env.ROUTE_ADAPTER = previousAdapter;
    if (previousKey === undefined) delete process.env.TENCENT_MAP_KEY;
    else process.env.TENCENT_MAP_KEY = previousKey;
  }
});
