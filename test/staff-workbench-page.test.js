'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const staffServicePath = path.join(root, 'miniprogram/services/staff.js');

function flush() {
  return new Promise(resolve => setImmediate(resolve));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function baseService(overrides = {}) {
  return {
    getCapabilities: async () => ({ staffEnabled: true, canUseStaffWorkbench: true, role: 'admin' }),
    listOrders: async () => ({ orders: [], hasMore: false, nextCursor: null }),
    getOrderDetail: async () => ({ orderId: 'order_1' }),
    advanceOrder: async () => ({ order: orderSummary(), idempotent: false }),
    listRefunds: async () => ({ refunds: [], hasMore: false, nextCursor: null }),
    reviewRefund: async () => ({ refund: refundSummary() }),
    queryRefund: async () => ({ refund: refundSummary() }),
    retryRefund: async () => ({ refund: refundSummary() }),
    createRequestId: prefix => `${prefix}_request`,
    isAccessError: error => ['STAFF_FORBIDDEN', 'STAFF_DISABLED', 'REFUND_FORBIDDEN'].includes(error && error.code),
    isConflictError: error => ['STAFF_ORDER_STATE_CONFLICT', 'REFUND_STATE_CONFLICT', 'INVALID_CURSOR'].includes(error && error.code),
    ...overrides
  };
}

function baseWx(overrides = {}) {
  return {
    navigateTo() {},
    navigateBack() {},
    switchTab() {},
    showToast() {},
    showModal(options) { options.success({ confirm: true }); },
    ...overrides
  };
}

function loadPage(relativePath, service, wxStub) {
  const modulePath = path.join(root, relativePath);
  let definition;
  global.wx = wxStub || baseWx();
  global.Page = value => { definition = value; };
  require.cache[require.resolve(staffServicePath)] = {
    id: staffServicePath,
    filename: staffServicePath,
    loaded: true,
    exports: service || baseService()
  };
  delete require.cache[require.resolve(modulePath)];
  require(modulePath);
  assert.ok(definition, `${relativePath} must register a Page`);
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) { this.data = { ...this.data, ...patch }; }
  };
}

function orderSummary(overrides = {}) {
  return {
    orderId: 'order_1', fulfillmentType: 'PICKUP', totalPriceCents: 1200,
    itemSummary: '蛋糕 × 1', status: 'PAID', refundStatus: 'NONE',
    fulfillmentPaused: false, version: 1, createdAt: 1, updatedAt: 2,
    scheduleSlot: null, ...overrides
  };
}

function refundSummary(overrides = {}) {
  return {
    refundId: 'refund_1', orderId: 'order_1', status: 'REQUESTED', amountCents: 1200,
    requestReason: '重复下单', updatedAt: 2, requestedAt: 1, version: 1, ...overrides
  };
}

test('my page capability refresh discards stale results and fails closed', async () => {
  const first = deferred();
  const second = deferred();
  const third = deferred();
  let capabilityCalls = 0;
  const page = loadPage(
    'miniprogram/pages/my/my.js',
    baseService({
      getCapabilities() {
        capabilityCalls += 1;
        return [first.promise, second.promise, third.promise][capabilityCalls - 1];
      }
    }),
    baseWx()
  );

  page.onLoad();
  page.onShow();
  assert.equal(capabilityCalls, 1, 'initial onShow must not duplicate onLoad capability request');
  page.onHide();
  page.onShow();
  second.resolve({ staffEnabled: true, canUseStaffWorkbench: true, role: 'admin' });
  await flush();
  assert.equal(page.data.canUseStaffWorkbench, true);
  assert.equal(page.data.operationsRoleLabel, '管理员');

  first.resolve({ staffEnabled: true, canUseStaffWorkbench: false, role: null });
  await flush();
  assert.equal(page.data.canUseStaffWorkbench, true, 'obsolete capability response must be ignored');

  page.onHide();
  page.onShow();
  third.reject(new Error('network unavailable'));
  await flush();
  assert.equal(page.data.canUseStaffWorkbench, false);
  assert.equal(page.data.operationsRoleLabel, '');
});

test('workbench keeps remote states and deduplicates cursor pages by order id', async () => {
  let listCalls = 0;
  const page = loadPage(
    'miniprogram/pages/staff-workbench/staff-workbench.js',
    baseService({
      listOrders: async options => {
        listCalls += 1;
        if (listCalls === 1) {
          assert.equal(options.cursor, null);
          return { orders: [orderSummary()], hasMore: true, nextCursor: 'cursor_1' };
        }
        assert.equal(options.cursor, 'cursor_1');
        return {
          orders: [
            orderSummary({ status: 'BAKING', version: 2, updatedAt: 3 }),
            orderSummary({ orderId: 'order_2', itemSummary: '曲奇 × 2', updatedAt: 3 })
          ],
          hasMore: false,
          nextCursor: null
        };
      }
    }),
    baseWx()
  );

  page.onLoad();
  page.onShow();
  await flush();
  await flush();
  assert.equal(page.data.orderState, 'success');
  assert.deepEqual(page.data.orders.map(order => order.orderId), ['order_1']);

  await page.loadOrders(false);
  assert.deepEqual(page.data.orders.map(order => order.orderId), ['order_1', 'order_2']);
  assert.equal(page.data.orders[0].status, 'BAKING');
  assert.equal(page.data.orderHasMore, false);
});

test('workbench clears protected state while capabilities are being revalidated', async () => {
  const revalidation = deferred();
  let capabilityCalls = 0;
  let advanceCalls = 0;
  const page = loadPage(
    'miniprogram/pages/staff-workbench/staff-workbench.js',
    baseService({
      getCapabilities() {
        capabilityCalls += 1;
        return capabilityCalls === 1
          ? Promise.resolve({ staffEnabled: true, canUseStaffWorkbench: true, role: 'admin' })
          : revalidation.promise;
      },
      listOrders: async () => ({ orders: [orderSummary()], hasMore: false, nextCursor: null }),
      advanceOrder: async () => {
        advanceCalls += 1;
        return { order: orderSummary({ status: 'BAKING', version: 2 }), idempotent: false };
      }
    }),
    baseWx()
  );

  page.onLoad();
  page.onShow();
  await flush();
  await flush();
  assert.equal(page.data.authorized, true);
  assert.equal(page.data.orders.length, 1);

  page.onHide();
  page.onShow();
  assert.equal(page.data.capabilityState, 'loading');
  assert.equal(page.data.authorized, false);
  assert.deepEqual(page.data.orders, []);
  assert.equal(page.data.orderDetail, null);

  page.onAdvanceOrder({ currentTarget: { dataset: { id: 'order_1' } } });
  assert.equal(advanceCalls, 0, 'stale authorization must not permit actions during revalidation');

  revalidation.resolve({ staffEnabled: true, canUseStaffWorkbench: true, role: 'admin' });
  await flush();
  await flush();
  assert.equal(page.data.authorized, true);
  assert.equal(page.data.orders.length, 1);
});

test('refund depth-guard denial clears protected state and exits workbench', async () => {
  const exits = [];
  const denial = Object.assign(new Error('退款权限已撤销'), { code: 'REFUND_FORBIDDEN' });
  const page = loadPage(
    'miniprogram/pages/staff-workbench/staff-workbench.js',
    baseService({ listRefunds: async () => { throw denial; } }),
    baseWx({ navigateBack(options) { exits.push(options.delta); } })
  );

  page.onLoad();
  page.onShow();
  await flush();
  await flush();
  page.setData({
    activeTab: 'refunds',
    refunds: [refundSummary()],
    orderDetail: {
      orderId: 'order_1', receiverPhone: '13800000000', receiverAddress: '完整收货地址'
    },
    detailOpen: true
  });

  await page.loadRefunds(true);
  assert.equal(page.data.authorized, false);
  assert.deepEqual(page.data.refunds, []);
  assert.equal(page.data.orderDetail, null);
  assert.equal(page.data.detailOpen, false);
  assert.deepEqual(exits, [1]);
});

test('old order action response cannot overwrite state after hide and reauthorization', async () => {
  const oldAction = deferred();
  const advanceCalls = [];
  const toasts = [];
  let listCalls = 0;
  const page = loadPage(
    'miniprogram/pages/staff-workbench/staff-workbench.js',
    baseService({
      listOrders: async () => {
        listCalls += 1;
        return {
          orders: [orderSummary(listCalls === 1
            ? { status: 'PAID', version: 1 }
            : { status: 'BAKING', version: 2, updatedAt: 4 })],
          hasMore: false,
          nextCursor: null
        };
      },
      advanceOrder(options) {
        advanceCalls.push(options);
        return oldAction.promise;
      }
    }),
    baseWx({
      showModal(options) { options.success({ confirm: true }); },
      showToast(options) { toasts.push(options.title); }
    })
  );

  page.onLoad();
  page.onShow();
  await flush();
  await flush();
  page.onAdvanceOrder({ currentTarget: { dataset: { id: 'order_1' } } });
  assert.equal(advanceCalls.length, 1);
  assert.deepEqual(advanceCalls[0], {
    orderId: 'order_1', requestId: 'order_request', expectedVersion: 1
  });
  assert.equal(Object.hasOwn(advanceCalls[0], 'nextStatus'), false);

  page.onHide();
  assert.equal(page.data.orderDetail, null);
  page.onShow();
  await flush();
  await flush();
  assert.equal(page.data.orders[0].status, 'BAKING');

  oldAction.resolve({
    order: orderSummary({ status: 'FINISHED', version: 9, updatedAt: 99 }),
    idempotent: false
  });
  await flush();
  assert.equal(page.data.orders[0].status, 'BAKING');
  assert.equal(page.data.actionSubmitting, false);
  assert.deepEqual(toasts, []);
});

test('old refund action denial cannot revoke a newly authorized page session', async () => {
  const oldQuery = deferred();
  const exits = [];
  const toasts = [];
  let refundListCalls = 0;
  const page = loadPage(
    'miniprogram/pages/staff-workbench/staff-workbench.js',
    baseService({
      listRefunds: async () => {
        refundListCalls += 1;
        return {
          refunds: [refundSummary({ status: 'PROCESSING', version: refundListCalls + 1 })],
          hasMore: false,
          nextCursor: null
        };
      },
      queryRefund: () => oldQuery.promise
    }),
    baseWx({
      navigateBack(options) { exits.push(options.delta); },
      showToast(options) { toasts.push(options.title); }
    })
  );

  page.onLoad();
  page.setData({ activeTab: 'refunds' });
  page.onShow();
  await flush();
  await flush();
  assert.equal(page.data.refunds[0].status, 'PROCESSING');

  page.onQueryRefund({ currentTarget: { dataset: { id: 'refund_1' } } });
  assert.equal(page.data.actionSubmitting, true);
  page.onHide();
  page.onShow();
  await flush();
  await flush();
  assert.equal(page.data.authorized, true);
  assert.equal(page.data.refunds[0].version, 3);

  oldQuery.reject(Object.assign(new Error('退款权限已撤销'), { code: 'REFUND_FORBIDDEN' }));
  await flush();
  assert.equal(page.data.authorized, true);
  assert.equal(page.data.refunds[0].version, 3);
  assert.equal(page.data.actionSubmitting, false);
  assert.deepEqual(exits, []);
  assert.deepEqual(toasts, []);
});

test('operations workbench is a hidden non-tab route with five administrator modules', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/app.json'), 'utf8'));
  const myWxml = fs.readFileSync(path.join(root, 'miniprogram/pages/my/my.wxml'), 'utf8');
  const workbenchWxml = fs.readFileSync(
    path.join(root, 'miniprogram/pages/staff-workbench/staff-workbench.wxml'), 'utf8'
  );

  assert.ok(app.pages.includes('pages/staff-workbench/staff-workbench'));
  for (const route of [
    'pages/product-management/product-management',
    'pages/store-settings/store-settings',
    'pages/admin-management/admin-management'
  ]) assert.ok(app.pages.includes(route));
  assert.equal(app.tabBar.list.some(item => item.pagePath === 'pages/staff-workbench/staff-workbench'), false);
  assert.match(myWxml, /wx:if="\{\{canUseStaffWorkbench\}\}"/);
  assert.match(myWxml, /运营工作台/);
  assert.doesNotMatch(myWxml, /员工履约工作台/);
  assert.match(workbenchWxml, /wx:for="\{\{modules\}\}"/);
  assert.match(workbenchWxml, /data-key="\{\{item\.key\}\}"/);
  assert.match(workbenchWxml, /orderState === 'loading'/);
  assert.match(workbenchWxml, /orderState === 'empty'/);
  assert.match(workbenchWxml, /orderState === 'error'/);
  assert.match(workbenchWxml, /orderState === 'success'/);
});

test('operations module navigation uses only the fixed route allowlist', async () => {
  const navigated = [];
  const page = loadPage(
    'miniprogram/pages/staff-workbench/staff-workbench.js',
    baseService(),
    baseWx({ navigateTo: options => navigated.push(options.url) })
  );
  page.onLoad();
  page.onShow();
  await flush();
  await flush();

  for (const key of ['products', 'content', 'store', 'admins', 'not-allowed']) {
    page.onModuleTap({ currentTarget: { dataset: { key } } });
  }
  assert.deepEqual(navigated, [
    '/pages/product-management/product-management',
    '/pages/public-content-admin/public-content-admin',
    '/pages/store-settings/store-settings',
    '/pages/admin-management/admin-management'
  ]);
});

test.after(() => {
  delete global.wx;
  delete global.Page;
  delete require.cache[require.resolve(staffServicePath)];
});
