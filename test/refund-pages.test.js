'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadRefund, requestWholeRefund } = require('../miniprogram/services/refund');

const root = path.resolve(__dirname, '..');

function flush() {
  return new Promise(resolve => setImmediate(resolve));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function detailResponse(overrides = {}) {
  return {
    result: {
      success: true,
      data: {
        order: {
          _id: 'ord_1', status: 'PAID', totalPriceCents: 1200, createdAt: 1,
          statusHistory: [], allowedActions: ['requestRefund'], ...overrides.order
        },
        refund: { status: 'NONE', amountCents: 1200, canRequest: true, ...overrides.refund },
        notifications: [], capabilities: { paymentAvailable: false }
      }
    }
  };
}

function loadDetailPage(wxStub) {
  const modulePath = path.join(root, 'miniprogram/pages/order-detail/order-detail.js');
  let definition;
  global.wx = wxStub;
  global.Page = value => { definition = value; };
  delete require.cache[require.resolve(modulePath)];
  require(modulePath);
  const page = {
    ...definition,
    data: { ...definition.data },
    setData(patch) { this.data = { ...this.data, ...patch }; }
  };
  return page;
}

function loadOrdersPage(wxStub) {
  const modulePath = path.join(root, 'miniprogram/pages/orders/orders.js');
  let definition;
  global.wx = wxStub;
  global.Page = value => { definition = value; };
  delete require.cache[require.resolve(modulePath)];
  require(modulePath);
  return {
    ...definition,
    data: { ...definition.data },
    setData(patch) { this.data = { ...this.data, ...patch }; }
  };
}

test('refund client sends only the dedicated refund actions and preserves request identity', async () => {
  const calls = [];
  const client = {
    cloud: {
      callFunction: async input => {
        calls.push(input);
        return { result: { success: true, data: { refund: { status: 'REQUESTED' } } } };
      }
    }
  };
  await requestWholeRefund({ client, orderId: 'ord_1', requestId: 'refund_request_1234', reason: 'changed mind' });
  await loadRefund({ client, orderId: 'ord_1' });
  assert.deepEqual(calls.map(call => call.data.action), ['refund.request', 'refund.detail']);
  assert.equal(calls[0].data.requestId, 'refund_request_1234');
  assert.equal(calls[0].data.orderAction, undefined);
});

test('order detail guards repeat refund taps and reuses the same request id after failure', async () => {
  const calls = [];
  const first = deferred();
  let attempt = 0;
  const wxStub = {
    cloud: {
      callFunction(input) {
        calls.push(input.data);
        attempt += 1;
        if (attempt === 1) return first.promise;
        return Promise.resolve({ result: { success: true, data: { refund: { status: 'REQUESTED' } } } });
      }
    },
    showModal(options) { options.success({ confirm: true, content: 'changed mind' }); },
    showToast() {}
  };
  const page = loadDetailPage(wxStub);
  page._pageActive = true;
  page.setData({ orderId: 'ord_1', order: { canRefund: true, totalText: '12.00' } });

  page.requestRefund();
  page.requestRefund();
  assert.equal(calls.length, 1);
  assert.equal(page.data.refundSubmitting, true);
  const stableRequestId = page.data.refundRequestId;
  first.resolve({ result: { success: false, code: 'INTERNAL_ERROR', errMsg: 'try again' } });
  await flush();
  await flush();
  assert.equal(page.data.refundSubmitting, false);
  assert.equal(page.data.refundRequestId, stableRequestId);

  page.requestRefund();
  await flush();
  const refundCalls = calls.filter(call => call.action === 'refund.request');
  assert.equal(refundCalls.length, 2);
  assert.equal(refundCalls[1].requestId, stableRequestId);
  assert.equal(page.data.refundRequestId, '');
});

test('order detail refreshes on show and ignores a response arriving after hide', async () => {
  const calls = [];
  const late = deferred();
  const wxStub = {
    cloud: {
      callFunction(input) {
        calls.push(input.data);
        return calls.length === 1 ? Promise.resolve(detailResponse()) : late.promise;
      }
    },
    showModal() {}, showToast() {}
  };
  const page = loadDetailPage(wxStub);
  page.setData({ orderId: 'ord_1' });
  page.onShow();
  await flush();
  assert.equal(calls[0].action, 'detail');
  assert.equal(page.data.refund.status, 'NONE');

  page.loadDetail();
  page.onHide();
  late.resolve(detailResponse({ refund: { status: 'SUCCEEDED', canRequest: false } }));
  await flush();
  assert.equal(page.data.refund.status, 'NONE');
});

test('order detail closes the modal tap race and unlocks a hidden refund submission on show', async () => {
  const refundCall = deferred();
  let modal;
  let modalCount = 0;
  const wxStub = {
    cloud: {
      callFunction(input) {
        if (input.data.action === 'refund.request') return refundCall.promise;
        return Promise.resolve(detailResponse());
      }
    },
    showModal(options) { modalCount += 1; modal = options; },
    showToast() {}
  };
  const page = loadDetailPage(wxStub);
  page._pageActive = true;
  page.setData({ orderId: 'ord_1', order: { canRefund: true, totalText: '12.00' } });
  page.requestRefund();
  page.requestRefund();
  assert.equal(modalCount, 1);
  modal.success({ confirm: true, content: 'changed mind' });
  assert.equal(page.data.refundSubmitting, true);
  page.onHide();
  page.onShow();
  assert.equal(page.data.refundSubmitting, false);
  refundCall.resolve({ result: { success: true, data: { refund: { status: 'REQUESTED' } } } });
  await flush();
  assert.equal(page.data.refundSubmitting, false);
});

test('order list ignores an older response after hide and a newer onShow refresh', async () => {
  const oldResponse = deferred();
  const newResponse = deferred();
  let callCount = 0;
  const page = loadOrdersPage({
    cloud: { callFunction() { callCount += 1; return callCount === 1 ? oldResponse.promise : newResponse.promise; } },
    navigateTo() {}
  });
  page.onShow();
  page.onHide();
  page.onShow();
  newResponse.resolve({ result: { success: true, data: {
    orders: [{ _id: 'new-order', status: 'PAID', items: [], totalPriceCents: 100 }], hasMore: false, nextCursor: null
  } } });
  await flush();
  oldResponse.resolve({ result: { success: true, data: {
    orders: [{ _id: 'old-order', status: 'PAID', items: [], totalPriceCents: 100 }], hasMore: false, nextCursor: null
  } } });
  await flush();
  assert.deepEqual(page.data.orders.map(order => order._id), ['new-order']);
});

test('customer pages render six refund states without replacing fulfillment status', () => {
  const detailJs = fs.readFileSync(path.join(root, 'miniprogram/pages/order-detail/order-detail.js'), 'utf8');
  const detailWxml = fs.readFileSync(path.join(root, 'miniprogram/pages/order-detail/order-detail.wxml'), 'utf8');
  const ordersJs = fs.readFileSync(path.join(root, 'miniprogram/pages/orders/orders.js'), 'utf8');
  const ordersWxml = fs.readFileSync(path.join(root, 'miniprogram/pages/orders/orders.wxml'), 'utf8');

  for (const state of ['NONE', 'REQUESTED', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REJECTED']) {
    assert.match(detailJs, new RegExp(`${state}:`));
  }
  assert.doesNotMatch(detailJs, /orderAction:\s*['"]requestRefund['"]/);
  assert.match(detailWxml, /refund\.status === 'NONE'/);
  assert.match(detailWxml, /safeRejectReason/);
  assert.match(detailWxml, /refundSubmitting/);
  assert.match(ordersJs, /refundStatus/);
  assert.match(ordersWxml, /refund-tag/);
  assert.match(ordersWxml, /statusText/);
});

test.after(() => {
  delete global.wx;
  delete global.Page;
});
