'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  BusinessError,
  deterministicId,
  eventDocumentId,
  fullAddress,
  nextStatus,
  validateId,
  validateRequestId
} = require('../core');
const { hash } = require('../observability');
const { createStaffService } = require('../staff/service');
const { createFakeCloud, requireWithCloud } = require('../../../test/support/fakeCloud');

function expectCode(promise, code) {
  return assert.rejects(promise, error => error instanceof BusinessError && error.code === code);
}

function order(overrides = {}) {
  return {
    _id: 'order-a',
    _openid: 'customer-a',
    fulfillmentType: 'STORE_PICKUP',
    totalPriceCents: 12800,
    items: [{
      goodsId: 'goods-a', name: '草莓蛋糕', spec: { size: '6寸' }, specText: '6寸',
      unitPriceCents: 12800, quantity: 1, imageUrl: '/image/goods/a.png'
    }],
    storeSnapshot: {
      name: '甜序木渎店', address: '苏州市吴中区木渎镇',
      coordinates: { latitude: 31.2, longitude: 120.5 }
    },
    addressSnapshot: null,
    routeSnapshot: { destination: { latitude: 31.3, longitude: 120.6 }, provider: 'test' },
    paymentTransactionId: 'provider-secret',
    scheduleSlot: { id: 'slot-a', label: '明天 10:00-11:00', startAt: 200, endAt: 300 },
    status: 'PAID',
    refundStatus: 'NONE',
    fulfillmentPaused: false,
    version: 1,
    statusHistory: [],
    createdAt: 50,
    updatedAt: 100,
    ...overrides
  };
}

function fixture(overrides = {}) {
  let clock = overrides.now || 1000;
  const initial = {
    roles: overrides.roles || [{ _id: 'role-admin-a', _openid: 'staff-a', role: 'admin' }],
    orders: overrides.orders || [order()],
    idempotency_records: [],
    order_notifications: [],
    audit_events: [],
    security_events: [],
    goods: [{ _id: 'goods-a', buyCount: 7 }],
    ...(overrides.initial || {})
  };
  const cloud = createFakeCloud(initial, {
    openid: overrides.openid || 'staff-a',
    failOn: overrides.failOn
  });
  const env = { FEATURE_STAFF_ENABLED: overrides.enabled === undefined ? 'true' : overrides.enabled };
  const dependencies = {
    db: cloud._database,
    command: cloud._database.command,
    BusinessError,
    deterministicId,
    eventDocumentId,
    fullAddress,
    nextStatus,
    validateId,
    validateRequestId,
    hash,
    env,
    now: () => ++clock
  };
  return {
    cloud,
    db: cloud._database,
    dependencies,
    env,
    service: createStaffService(dependencies)
  };
}

function advanceEvent(overrides = {}) {
  return {
    action: 'staff.orderAdvance',
    orderId: 'order-a',
    requestId: 'staff_advance_0001',
    expectedVersion: 1,
    ...overrides
  };
}

test('capabilities and protected operations require exactly one trusted role before the feature flag', async () => {
  const customer = fixture({ roles: [], enabled: 'false' });
  assert.deepEqual(await customer.service.capabilities({ action: 'staff.capabilities' }, 'customer-a'), {
    staffEnabled: false, canUseStaffWorkbench: false, role: null
  });
  await expectCode(customer.service.orderList({ action: 'staff.orderList' }, 'customer-a'), 'STAFF_FORBIDDEN');
  assert.equal(customer.db.dump('security_events')[0].reason, 'STAFF_FORBIDDEN');

  const admin = fixture({
    roles: [{ _id: 'role-admin-a', _openid: 'staff-a', role: 'admin' }]
  });
  assert.deepEqual(await admin.service.capabilities({ action: 'staff.capabilities' }, 'staff-a'), {
    staffEnabled: true, canUseStaffWorkbench: true, role: 'admin'
  });

  const legacyStaff = fixture({
    roles: [{ _id: 'role-staff-a', _openid: 'staff-a', role: 'staff' }]
  });
  assert.deepEqual(await legacyStaff.service.capabilities({ action: 'staff.capabilities' }, 'staff-a'), {
    staffEnabled: false, canUseStaffWorkbench: false, role: null
  });
  await expectCode(legacyStaff.service.orderList({ action: 'staff.orderList' }, 'staff-a'), 'STAFF_FORBIDDEN');

  const duplicate = fixture({
    roles: [
      { _id: 'role-1', _openid: 'staff-a', role: 'staff' },
      { _id: 'role-2', _openid: 'staff-a', role: 'admin' }
    ]
  });
  await expectCode(duplicate.service.orderList({ action: 'staff.orderList' }, 'staff-a'), 'STAFF_FORBIDDEN');

  const disabled = fixture({ enabled: 'false' });
  await expectCode(disabled.service.orderList({ action: 'staff.orderList' }, 'staff-a'), 'STAFF_DISABLED');
  assert.deepEqual(await disabled.service.capabilities({ action: 'staff.capabilities' }, 'staff-a'), {
    staffEnabled: false, canUseStaffWorkbench: false, role: 'admin'
  });
});

test('forged identity fields are rejected and recorded without trusting their values', async () => {
  const ctx = fixture();
  await expectCode(ctx.service.orderList({
    action: 'staff.orderList', _openid: 'staff-a', role: 'admin'
  }, 'customer-a'), 'STAFF_FORBIDDEN');
  const [evidence] = ctx.db.dump('security_events');
  assert.equal(evidence.reason, 'FORGED_IDENTITY_FIELDS');
  assert.deepEqual(evidence.fieldNames, ['_openid', 'role']);
  assert.equal(evidence.actorHash, hash('customer-a'));
  assert.equal(JSON.stringify(evidence).includes('customer-a'), false);
});

test('order list uses stable complete cursors and summary DTOs exclude fulfillment secrets', async () => {
  const ctx = fixture({
    orders: [
      order({ _id: 'order-c', updatedAt: 200 }),
      order({ _id: 'order-b', updatedAt: 200 }),
      order({ _id: 'order-a', updatedAt: 100 })
    ]
  });
  const first = await ctx.service.orderList({ action: 'staff.orderList', pageSize: 2 }, 'staff-a');
  assert.deepEqual(first.orders.map(item => item.orderId), ['order-c', 'order-b']);
  assert.equal(first.hasMore, true);
  const second = await ctx.service.orderList({
    action: 'staff.orderList', pageSize: 2, cursor: first.nextCursor
  }, 'staff-a');
  assert.deepEqual(second.orders.map(item => item.orderId), ['order-a']);
  assert.equal(second.hasMore, false);

  const serialized = JSON.stringify(first.orders);
  for (const forbidden of ['_openid', 'phone', 'addressSnapshot', 'routeSnapshot', 'coordinates', 'paymentTransactionId']) {
    assert.equal(serialized.includes(forbidden), false);
  }
  await expectCode(ctx.service.orderList({
    action: 'staff.orderList', cursor: first.nextCursor, status: 'PAID'
  }, 'staff-a'), 'INVALID_CURSOR');
  await expectCode(ctx.service.orderList({ action: 'staff.orderList', cursor: 'not-canonical' }, 'staff-a'), 'INVALID_CURSOR');
});

test('order detail returns only the delivery fields needed by staff', async () => {
  const ctx = fixture({
    orders: [order({
      fulfillmentType: 'DELIVERY',
      addressSnapshot: {
        name: '张三', phone: '13800138000', province: '江苏省', city: '苏州市',
        district: '吴中区', street: '木渎镇', detail: '花样城 101',
        coordinates: { latitude: 31.2, longitude: 120.5 }
      }
    })]
  });
  const result = await ctx.service.orderDetail({ action: 'staff.orderDetail', orderId: 'order-a' }, 'staff-a');
  assert.deepEqual(result.order.receiver, {
    name: '张三', phone: '13800138000', formattedAddress: '江苏省苏州市吴中区木渎镇花样城 101'
  });
  assert.deepEqual(result.order.store, { name: '甜序木渎店', address: '苏州市吴中区木渎镇' });
  const serialized = JSON.stringify(result.order);
  for (const forbidden of ['_openid', 'addressSnapshot', 'routeSnapshot', 'coordinates', 'latitude', 'longitude', 'paymentTransactionId']) {
    assert.equal(serialized.includes(forbidden), false);
  }
});

test('replaying the first advance after later advances returns the exact first state without side effects', async () => {
  const ctx = fixture();
  const first = await ctx.service.orderAdvance(advanceEvent(), 'staff-a');
  assert.equal(first.idempotent, false);
  assert.equal(first.order.status, 'BAKING');
  assert.equal(first.order.version, 2);

  const second = await ctx.service.orderAdvance(advanceEvent({
    requestId: 'staff_advance_0002', expectedVersion: 2
  }), 'staff-a');
  assert.equal(second.order.status, 'READY_FOR_PICKUP');
  assert.equal(second.order.version, 3);

  const replay = await ctx.service.orderAdvance(advanceEvent(), 'staff-a');
  assert.equal(replay.idempotent, true);
  assert.equal(replay.order.status, first.order.status);
  assert.equal(replay.order.version, first.order.version);
  assert.equal(replay.order.updatedAt, first.order.updatedAt);

  const stored = ctx.db.dump('orders')[0];
  assert.equal(stored.status, 'READY_FOR_PICKUP');
  assert.equal(stored.version, 3);
  assert.equal(stored.statusHistory.length, 2);
  assert.equal(ctx.db.dump('idempotency_records').length, 2);
  assert.equal(ctx.db.dump('order_notifications').length, 2);
  assert.equal(ctx.db.dump('audit_events').length, 2);
  assert.equal(ctx.db.dump('goods')[0].buyCount, 7);
});

test('pickup and delivery orders complete only through server-owned fulfillment paths', async () => {
  const scenarios = [
    { fulfillmentType: 'STORE_PICKUP', expected: ['BAKING', 'READY_FOR_PICKUP', 'FINISHED'] },
    { fulfillmentType: 'DELIVERY', expected: ['BAKING', 'SHIPPING', 'FINISHED'] }
  ];

  for (const scenario of scenarios) {
    const ctx = fixture({ orders: [order({ fulfillmentType: scenario.fulfillmentType })] });
    for (let index = 0; index < scenario.expected.length; index += 1) {
      const result = await ctx.service.orderAdvance(advanceEvent({
        requestId: `${scenario.fulfillmentType.toLowerCase()}_advance_000${index + 1}`,
        expectedVersion: index + 1
      }), 'staff-a');
      assert.equal(result.order.status, scenario.expected[index]);
      assert.equal(result.order.version, index + 2);
    }

    const stored = ctx.db.dump('orders')[0];
    assert.equal(stored.status, 'FINISHED');
    assert.equal(Number.isFinite(stored.finishedAt), true);
    assert.deepEqual(stored.statusHistory.map(item => item.to), scenario.expected);
    assert.equal(ctx.db.dump('idempotency_records').length, 3);
    assert.equal(ctx.db.dump('order_notifications').length, 3);
    assert.equal(ctx.db.dump('audit_events').length, 3);
    assert.equal(ctx.db.dump('goods')[0].buyCount, 7);
  }

  const forgedTarget = fixture();
  await expectCode(forgedTarget.service.orderAdvance(advanceEvent({ nextStatus: 'FINISHED' }), 'staff-a'), 'INVALID_ARGUMENT');
  assert.equal(forgedTarget.db.dump('orders')[0].status, 'PAID');
  assert.equal(forgedTarget.db.dump('order_notifications').length, 0);
});

test('delivery advancement, actor idempotency boundary and conflicts fail closed', async () => {
  const delivery = fixture({ orders: [order({ fulfillmentType: 'DELIVERY', status: 'BAKING', version: 2 })] });
  const shipped = await delivery.service.orderAdvance(advanceEvent({ expectedVersion: 2 }), 'staff-a');
  assert.equal(shipped.order.status, 'SHIPPING');

  const otherActor = fixture({
    roles: [
      { _id: 'role-a', _openid: 'staff-a', role: 'admin' },
      { _id: 'role-b', _openid: 'staff-b', role: 'admin' }
    ]
  });
  await otherActor.service.orderAdvance(advanceEvent(), 'staff-a');
  await expectCode(otherActor.service.orderAdvance(advanceEvent(), 'staff-b'), 'STAFF_ORDER_STATE_CONFLICT');

  const refunded = fixture({ orders: [order({ refundStatus: 'SUCCEEDED' })] });
  await expectCode(refunded.service.orderAdvance(advanceEvent(), 'staff-a'), 'STAFF_ORDER_STATE_CONFLICT');
  assert.equal(refunded.db.dump('orders')[0].status, 'PAID');
  assert.equal(refunded.db.dump('order_notifications').length, 0);
  assert.equal(refunded.db.dump('security_events')[0].reason, 'STAFF_REFUND_BLOCKED');

  const terminal = fixture({ orders: [order({ status: 'FINISHED' })] });
  await expectCode(terminal.service.orderAdvance(advanceEvent(), 'staff-a'), 'STAFF_ORDER_STATE_CONFLICT');
  assert.equal(terminal.db.dump('security_events')[0].reason, 'STAFF_ILLEGAL_TRANSITION');
});

test('transaction failure rolls back the order, idempotency record, notification and audit together', async () => {
  const ctx = fixture({
    failOn: ({ operation, collectionName }) => operation === 'set' && collectionName === 'order_notifications'
  });
  await assert.rejects(ctx.service.orderAdvance(advanceEvent(), 'staff-a'), /Injected failure/);
  const stored = ctx.db.dump('orders')[0];
  assert.equal(stored.status, 'PAID');
  assert.equal(stored.version, 1);
  assert.equal(stored.statusHistory.length, 0);
  assert.equal(ctx.db.dump('idempotency_records').length, 0);
  assert.equal(ctx.db.dump('order_notifications').length, 0);
  assert.equal(ctx.db.dump('audit_events').length, 0);
});

test('database read failures are not disguised as STAFF_ORDER_NOT_FOUND', async () => {
  const ctx = fixture();
  const failingDb = {
    command: ctx.db.command,
    collection(name) {
      if (name !== 'orders') return ctx.db.collection(name);
      return {
        where() {
          return {
            limit() {
              return { get: async () => { throw new Error('database unavailable'); } };
            }
          };
        }
      };
    },
    startTransaction: () => ctx.db.startTransaction()
  };
  const service = createStaffService({ ...ctx.dependencies, db: failingDb, command: failingDb.command });
  await assert.rejects(
    service.orderDetail({ action: 'staff.orderDetail', orderId: 'order-a' }, 'staff-a'),
    error => error.message === 'database unavailable' && error.code !== 'STAFF_ORDER_NOT_FOUND'
  );
  assert.equal(ctx.db.dump('security_events').length, 0);
});

test('index routes staff actions and only feature-gates manual refund operations', async () => {
  const previous = process.env.FEATURE_STAFF_ENABLED;
  process.env.FEATURE_STAFF_ENABLED = 'false';
  try {
    const cloud = createFakeCloud({
      roles: [{ _id: 'role-admin-a', _openid: 'staff-a', role: 'admin' }],
      orders: [order()], refunds: [], security_events: [], audit_events: [], idempotency_records: [],
      order_notifications: []
    }, { openid: 'staff-a' });
    const service = requireWithCloud(path.resolve(__dirname, '../index.js'), cloud);
    const capabilities = await service.main({ action: 'staff.capabilities' });
    assert.deepEqual(capabilities.data, {
      staffEnabled: false, canUseStaffWorkbench: false, role: 'admin'
    });

    const list = await service.main({ action: 'staff.orderList' });
    assert.equal(list.success, false);
    assert.equal(list.code, 'STAFF_DISABLED');
    const refundList = await service.main({ action: 'refund.staffList' });
    assert.equal(refundList.success, false);
    assert.equal(refundList.code, 'STAFF_DISABLED');

    const query = await service.main({ action: 'refund.query', refundId: 'missing-refund' });
    assert.equal(query.success, false);
    assert.equal(query.code, 'REFUND_STATE_CONFLICT');
  } finally {
    if (previous === undefined) delete process.env.FEATURE_STAFF_ENABLED;
    else process.env.FEATURE_STAFF_ENABLED = previous;
  }
});
