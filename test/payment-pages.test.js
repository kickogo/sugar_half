'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { payOrder } = require('../miniprogram/services/payment');

function paymentClient({ queryState = 'PENDING', requestFailure = null, queryFailure = null, requestHangs = false } = {}) {
  const calls = [];
  return {
    calls,
    cloud: {
      callFunction: async ({ data }) => {
        calls.push(data);
        if (data.action === 'payment.create') {
          return { result: { success: true, data: {
            attemptId: 'pat_1', orderId: data.orderId, state: 'PREPAY_READY',
            requestPayment: { timeStamp: '1', nonceStr: 'n', package: 'prepay_id=x', signType: 'RSA', paySign: 's' }
          } } };
        }
        if (queryFailure) throw queryFailure;
        return { result: { success: true, data: { attemptId: 'pat_1', orderId: data.orderId, state: queryState } } };
      }
    },
    requestPayment(options) {
      calls.push({ action: 'wx.requestPayment' });
      if (requestHangs) return;
      if (requestFailure) options.fail(requestFailure);
      else options.success({ errMsg: 'requestPayment:ok' });
    }
  };
}

test('shared payment service always asks the server for the authoritative result', async () => {
  const client = paymentClient({ queryState: 'CONFIRMED', requestFailure: { errMsg: 'requestPayment:fail timeout' } });
  const result = await payOrder({ client, orderId: 'ord_1', requestId: 'request_1234' });
  assert.equal(result.state, 'CONFIRMED');
  assert.deepEqual(client.calls.map(call => call.action), ['payment.create', 'wx.requestPayment', 'payment.query']);
});

test('user cancellation stays payable and query failure remains pending', async () => {
  const cancelled = await payOrder({
    client: paymentClient({ requestFailure: { errMsg: 'requestPayment:fail cancel' } }),
    orderId: 'ord_1',
    requestId: 'request_1234'
  });
  assert.equal(cancelled.state, 'CANCELLED');

  const unknown = await payOrder({
    client: paymentClient({ queryFailure: new Error('timeout') }),
    orderId: 'ord_1',
    requestId: 'request_1234'
  });
  assert.equal(unknown.state, 'PENDING');
});

test('requestPayment timeout still converges through the server query', async () => {
  const client = paymentClient({ requestHangs: true, queryState: 'CONFIRMED' });
  const result = await payOrder({
    client,
    orderId: 'ord_1',
    requestId: 'request_1234',
    requestTimeoutMs: 5
  });
  assert.equal(result.state, 'CONFIRMED');
  assert.deepEqual(client.calls.map(call => call.action), ['payment.create', 'wx.requestPayment', 'payment.query']);
});

test('checkout and order detail reuse payment service and never send direct pay transition', () => {
  const root = path.resolve(__dirname, '..');
  const checkout = fs.readFileSync(path.join(root, 'miniprogram/pages/checkout/checkout.js'), 'utf8');
  const detail = fs.readFileSync(path.join(root, 'miniprogram/pages/order-detail/order-detail.js'), 'utf8');
  assert.match(checkout, /services\/payment/);
  assert.match(detail, /services\/payment/);
  assert.doesNotMatch(checkout, /orderAction:\s*['"]pay['"]/);
  assert.doesNotMatch(detail, /orderAction:\s*['"]pay['"]/);
});
