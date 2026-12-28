'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const staff = require('../miniprogram/services/staff');

function clientWith(handler) {
  return { cloud: { callFunction: handler } };
}

function success(data) {
  return Promise.resolve({ result: { success: true, data } });
}

test('staff service sends dedicated action intents without client identity or next status', async () => {
  const calls = [];
  const client = clientWith(input => {
    calls.push(input);
    const action = input.data.action;
    if (action === 'staff.capabilities') {
      return success({ staffEnabled: true, canUseStaffWorkbench: true, role: 'admin' });
    }
    if (action === 'staff.orderList') return success({ orders: [], hasMore: false, nextCursor: null });
    if (action === 'staff.orderDetail') return success({ order: { orderId: 'order_1' } });
    if (action === 'staff.orderAdvance') return success({ order: { orderId: 'order_1' }, idempotent: false });
    if (action === 'refund.staffList') return success({ refunds: [], hasMore: false, nextCursor: null });
    return success({ refund: { refundId: 'refund_1' } });
  });

  await staff.getCapabilities({ client });
  await staff.listOrders({ client, status: 'PAID', cursor: 'cursor_1', pageSize: 20 });
  await staff.getOrderDetail({ client, orderId: 'order_1' });
  await staff.advanceOrder({ client, orderId: 'order_1', requestId: 'request_1', expectedVersion: 2 });
  await staff.listRefunds({ client, status: 'REQUESTED', cursor: 'cursor_2', limit: 20 });
  await staff.reviewRefund({
    client, refundId: 'refund_1', decision: 'reject', reason: '资料不完整',
    requestId: 'request_2', expectedVersion: 3
  });
  await staff.queryRefund({ client, refundId: 'refund_1' });
  await staff.retryRefund({ client, refundId: 'refund_1', requestId: 'request_3', expectedVersion: 4 });

  assert.deepEqual(calls.map(call => call.name), Array(8).fill('mp_orderService'));
  assert.deepEqual(calls.map(call => call.data.action), [
    'staff.capabilities', 'staff.orderList', 'staff.orderDetail', 'staff.orderAdvance',
    'refund.staffList', 'refund.review', 'refund.query', 'refund.retry'
  ]);
  for (const call of calls) {
    for (const forbidden of ['_openid', 'openid', 'OPENID', 'role', 'actor', 'isAdmin', 'nextStatus']) {
      assert.equal(Object.hasOwn(call.data, forbidden), false, `${forbidden} must not be sent`);
    }
  }
  assert.deepEqual(calls[3].data, {
    action: 'staff.orderAdvance', orderId: 'order_1', requestId: 'request_1', expectedVersion: 2
  });
});

test('staff service preserves access errors including refund depth guard failures', async () => {
  for (const code of ['STAFF_FORBIDDEN', 'STAFF_DISABLED', 'REFUND_FORBIDDEN']) {
    const client = clientWith(() => Promise.resolve({ result: { success: false, code } }));
    await assert.rejects(
      staff.listRefunds({ client }),
      error => error.code === code && staff.isAccessError(error) === true
    );
  }
});

test('staff service preserves existing refund domain codes with safe messages', async () => {
  for (const code of [
    'REFUND_DISABLED', 'REFUND_CONFIG_INVALID', 'REFUND_STATE_CONFLICT',
    'REFUND_FACT_MISMATCH', 'REFUND_PROVIDER_ERROR', 'REFUND_RESPONSE_INVALID'
  ]) {
    const client = clientWith(() => Promise.resolve({
      result: { success: false, code, errMsg: 'raw provider detail' }
    }));
    await assert.rejects(
      staff.queryRefund({ client, refundId: 'refund_1' }),
      error => error.code === code && error.message === staff.ERROR_MESSAGES[code]
        && !error.message.includes('provider detail')
    );
  }
});

test('staff service maps unknown failures and rejects malformed successful responses', async () => {
  const networkClient = clientWith(() => Promise.reject(new Error('raw provider secret')));
  await assert.rejects(
    staff.getCapabilities({ client: networkClient }),
    error => error.code === 'STAFF_SERVICE_ERROR' && !error.message.includes('provider secret')
  );

  const malformedClient = clientWith(() => success({ orders: {}, hasMore: 'yes', nextCursor: 1 }));
  await assert.rejects(
    staff.listOrders({ client: malformedClient }),
    error => error.code === 'STAFF_RESPONSE_INVALID'
  );

  const malformedItemClient = clientWith(() => success({
    orders: [{ orderId: 'order_1' }, null], hasMore: false, nextCursor: null
  }));
  await assert.rejects(
    staff.listOrders({ client: malformedItemClient }),
    error => error.code === 'STAFF_RESPONSE_INVALID'
  );

  const inconsistentCapabilityClient = clientWith(() => success({
    staffEnabled: true, canUseStaffWorkbench: true, role: null
  }));
  await assert.rejects(
    staff.getCapabilities({ client: inconsistentCapabilityClient }),
    error => error.code === 'STAFF_RESPONSE_INVALID'
  );

  const legacyStaffClient = { cloud: { callFunction: async () => success({
    staffEnabled: true, canUseStaffWorkbench: true, role: 'staff'
  }) } };
  await assert.rejects(
    staff.getCapabilities({ client: legacyStaffClient }),
    error => error.code === 'STAFF_RESPONSE_INVALID'
  );
});

test('staff service validates versions, pagination and refund rejection reason before calling cloud', async () => {
  let calls = 0;
  const client = clientWith(() => {
    calls += 1;
    return success({ refund: {} });
  });

  await assert.rejects(
    staff.advanceOrder({ client, orderId: 'order_1', requestId: 'request_1', expectedVersion: 0 }),
    error => error.code === 'INVALID_ARGUMENT'
  );
  await assert.rejects(
    staff.listOrders({ client, pageSize: 51 }),
    error => error.code === 'INVALID_ARGUMENT'
  );
  await assert.rejects(
    staff.reviewRefund({
      client, refundId: 'refund_1', decision: 'reject', reason: '',
      requestId: 'request_2', expectedVersion: 1
    }),
    error => error.code === 'INVALID_ARGUMENT'
  );
  assert.equal(calls, 0);
});
