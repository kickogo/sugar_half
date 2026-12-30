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

test('仅已授权的管理员可扫码，拒绝非会员码，单次核验只展示服务端等级', async () => {
  const scans = [], calls = [], modals = [], toasts = [];
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js', baseService(), baseWx({
    scanCode: options => scans.push(options),
    showModal: options => modals.push(options),
    showToast: options => toasts.push(options.title),
    cloud: { callFunction: async ({ name, data }) => {
      calls.push({ name, data });
      return { result: { success: true, data: { verified: true, level: 3, _openid: 'private' } } };
    } }
  }));
  page.onLoad();
  page.onShow();
  const unauthorized = page.onScanMember();
  await unauthorized;
  await flush();
  assert.equal(scans.length, 0);
  const bad = page.onScanMember();
  scans[0].success({ result: 'https://example.org/?token=123456789012' });
  await bad;
  assert.equal(calls.length, 0);
  assert.equal(toasts.length, 1);
  const pending = page.onScanMember();
  await page.onScanMember();
  assert.equal(scans.length, 2);
  assert.equal(scans[1].onlyFromCamera, true);
  assert.deepEqual(scans[1].scanType, ['qrCode']);
  scans[1].success({ result: '001234567890' });
  await pending;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'mp_benefitService');
  assert.equal(calls[0].data.action, 'club.verify');
  assert.equal(calls[0].data.token, '001234567890');
  assert.match(modals[0].content, /LV\. 3.+心动/);
  assert.doesNotMatch(JSON.stringify([modals, toasts, page.data]), /001234567890|private/);
  assert.equal(page.data.actionSubmitting, false);
});

test('工作台重启后丢弃旧扫码和核验结果，权限拒绝清理当前工作台', async () => {
  const scans = [], calls = [], exits = [], messages = [];
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js', baseService(), baseWx({
    scanCode: options => scans.push(options),
    showModal: options => messages.push(options.content),
    showToast: options => messages.push(options.title),
    navigateBack: options => exits.push(options.delta),
    cloud: { callFunction: () => {
      const call = deferred();
      calls.push(call);
      return call.promise;
    } }
  }));
  page.onLoad();
  page.onShow();
  await flush();
  const oldScan = page.onScanMember();
  page.onHide();
  page.onShow();
  await flush();
  scans[0].success({ result: '001234567890' });
  await oldScan;
  assert.equal(calls.length, 0);
  const oldVerify = page.onScanMember();
  scans[1].success({ result: '001234567890' });
  await flush();
  page.onHide();
  page.onShow();
  await flush();
  calls[0].resolve({ result: { success: false, code: 'FORBIDDEN' } });
  await oldVerify;
  assert.equal(page.data.authorized, true);
  assert.deepEqual(messages, []);
  const denied = page.onScanMember();
  scans[2].success({ result: '001234567890' });
  await flush();
  calls[1].resolve({ result: { success: false, code: 'FORBIDDEN', errMsg: 'sensitive' } });
  await denied;
  assert.equal(page.data.authorized, false);
  assert.deepEqual(page.data.orders, []);
  assert.deepEqual(exits, [1]);
  assert.doesNotMatch(messages.join(), /sensitive/);
});

test('operations workbench is a hidden non-tab route with protected operations modules', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'miniprogram/app.json'), 'utf8'));
  const myWxml = fs.readFileSync(path.join(root, 'miniprogram/pages/my/my.wxml'), 'utf8');
  const workbenchWxml = fs.readFileSync(
    path.join(root, 'miniprogram/pages/staff-workbench/staff-workbench.wxml'), 'utf8'
  );

  assert.ok(app.pages.includes('pages/staff-workbench/staff-workbench'));
  for (const route of [
    'pages/business-insights/business-insights',
    'pages/product-management/product-management',
    'pages/store-decoration/store-decoration',
    'pages/store-settings/store-settings',
    'pages/admin-management/admin-management'
  ]) assert.ok(app.pages.includes(route));
  assert.equal(app.tabBar.list.some(item => item.pagePath === 'pages/staff-workbench/staff-workbench'), false);
  assert.equal(app.tabBar.list.some(item => item.pagePath === 'pages/store-decoration/store-decoration'), false);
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

  const productsIndex = page.data.modules.findIndex(item => item.key === 'products');
  assert.ok(productsIndex >= 0);
  assert.equal(page.data.modules[productsIndex + 1].key, 'decoration');
  assert.equal(page.data.modules[productsIndex + 1].name, '门店装修');
  for (const key of ['insights', 'products', 'decoration', 'content', 'store', 'admins', 'not-allowed']) {
    page.onModuleTap({ currentTarget: { dataset: { key } } });
  }
  assert.deepEqual(navigated, [
    '/pages/business-insights/business-insights',
    '/pages/product-management/product-management',
    '/pages/store-decoration/store-decoration',
    '/pages/public-content-admin/public-content-admin',
    '/pages/store-settings/store-settings'
  ]);
  assert.equal(page.data.modules.some(item => item.key === 'admins'), false);
  page.onHide();
  page.onModuleTap({ currentTarget: { dataset: { key: 'decoration' } } });
  assert.equal(navigated.length, 5, '隐藏后不允许通过旧入口继续访问装修页');
});

test('administrator management disappears after a super admin loses that role', async () => {
  let role = 'super_admin';
  const navigated = [];
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js',
    baseService({ getCapabilities: async () => ({ canUseStaffWorkbench: true, role }) }),
    baseWx({ navigateTo: options => navigated.push(options.url) }));
  const tap = () => page.onModuleTap({ currentTarget: { dataset: { key: 'admins' } } });
  page.onLoad();
  page.onShow();
  await flush();
  assert.equal(page.data.roleLabel, '超级管理员');
  tap();
  assert.deepEqual(navigated, ['/pages/admin-management/admin-management']);
  page.onHide();
  assert.deepEqual(page.data.modules, []);
  role = 'admin';
  page.onShow();
  await flush();
  assert.equal(page.data.authorized, true);
  assert.equal(page.data.modules.some(item => item.key === 'admins'), false);
  tap();
  assert.equal(navigated.length, 1);
});

test('首屏触底不重复请求，切换订单筛选后忽略上一次响应', async () => {
  const older = deferred();
  const calls = [];
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js', baseService({
    listOrders(options) {
      calls.push(options);
      return options.status === 'BAKING'
        ? Promise.resolve({ orders: [orderSummary({ status: 'BAKING' })], hasMore: false, nextCursor: null })
        : older.promise;
    }
  }));
  page.onLoad();
  page.onShow();
  await flush();
  page.onReachBottom();
  assert.equal(calls.length, 1);
  page.onOrderFilterTap({ currentTarget: { dataset: { status: 'BAKING' } } });
  await flush();
  older.resolve({ orders: [orderSummary()], hasMore: true, nextCursor: 'old' });
  await flush();
  assert.deepEqual(calls, [
    { status: '', cursor: null, pageSize: 20 },
    { status: 'BAKING', cursor: null, pageSize: 20 }
  ]);
  assert.equal(page.data.orders[0].statusLabel, '制作中');
  assert.equal(page.data.orderCursor, null);
  assert.equal(page.data.orderHasMore, false);
});

test('退款翻页失败可从原位置重试，合并重复记录并停止重复游标', async () => {
  const next = deferred();
  const calls = [];
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js', baseService({
    listRefunds(options) {
      calls.push(options);
      if (calls.length === 1) return Promise.resolve({ refunds: [refundSummary()], hasMore: true, nextCursor: 'more' });
      if (calls.length === 2) return next.promise;
      return Promise.resolve({
        refunds: [refundSummary({ status: 'SUCCEEDED' }), refundSummary({ refundId: 'refund_2' })],
        hasMore: true, nextCursor: 'more'
      });
    }
  }));
  page.onLoad();
  page.onShow();
  await flush();
  page.onTabTap({ currentTarget: { dataset: { tab: 'refunds' } } });
  page.onReachBottom();
  await flush();
  const pending = page.loadRefunds(false);
  page.onReachBottom();
  assert.equal(calls.length, 2);
  next.reject(new Error('请求超时'));
  await pending;
  assert.equal(page.data.refundLoadMoreError, '请求超时');
  assert.equal(page.data.refunds.length, 1);
  await page.loadRefunds(false);
  page.onReachBottom();
  assert.deepEqual(calls, [
    { status: '', cursor: null, limit: 20 },
    { status: '', cursor: 'more', limit: 20 },
    { status: '', cursor: 'more', limit: 20 }
  ]);
  assert.equal(page.data.refundLoadMoreError, '');
  assert.equal(page.data.refundHasMore, false);
  assert.deepEqual(page.data.refunds.map(row => row.refundId), ['refund_1', 'refund_2']);
  assert.equal(page.data.refunds[0].statusLabel, '已退款');
});

test('退出工作台后丢弃未完成的订单读取，不能重新显示订单', async () => {
  const pending = deferred();
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js', baseService({
    listOrders: () => pending.promise
  }));
  page.onLoad();
  page.onShow();
  await flush();
  page.onHide();
  pending.resolve({ orders: [orderSummary()], hasMore: false, nextCursor: null });
  await flush();
  assert.deepEqual(page.data.orders, []);
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.orderState, 'idle');
});

test('待制作订单开始制作后移出筛选，详情继续显示，旧翻页不能回填', async () => {
  const next = deferred();
  const items = ['6寸', '8寸'].map(specText => ({ name: '蛋糕', goodsId: 'same', specText, quantity: 1 }));
  const order = orderSummary({ items, receiver: { name: '收件人', phone: '仅详情可见' } });
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js', baseService({
    listOrders: ({ cursor }) => cursor ? next.promise : Promise.resolve({
      orders: [orderSummary(), orderSummary({ orderId: 'order_2' })], hasMore: true, nextCursor: 'next'
    }),
    getOrderDetail: async () => order,
    advanceOrder: async () => ({ order: { ...order, version: 2, status: 'BAKING' } })
  }));
  page.setData({ orderStatus: 'PAID' });
  page.onLoad();
  page.onShow();
  await flush();
  const oldRequest = page.loadOrders(false);
  const event = { currentTarget: { dataset: { id: order.orderId } } };
  page.onOrderTap(event);
  await flush();
  assert.equal(new Set(page.data.orderDetail.items.map(item => item.rowId)).size, 2);
  page.onAdvanceOrder(event);
  await flush();
  assert.equal(page.data.orderDetail.status, 'BAKING');
  assert.equal(page.data.orderDetail.receiverPhone, '仅详情可见');
  assert.deepEqual(page.data.orders.map(row => row.orderId), ['order_2']);
  assert.equal(page.data.orderLoadingMore, false);
  assert.equal(page.data.orderCursor, 'next');
  next.resolve({ orders: [orderSummary()], hasMore: false });
  await oldRequest;
  assert.deepEqual(page.data.orders.map(row => row.orderId), ['order_2']);
  page.closeOrderDetail();
  assert.equal(page.data.orderDetail, null);
});

test('全部订单同步推进结果时仅保留摘要，取消不发请求，离开页面后确认无效', async () => {
  const prompts = [];
  let writes = 0;
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js', baseService({
    listOrders: async () => ({ orders: [orderSummary()] }),
    advanceOrder: async () => {
      writes += 1;
      return { order: orderSummary({ version: 2, status: 'BAKING', items: [], receiver: { phone: '仅详情可见' } }) };
    }
  }), baseWx({ showModal(options) { prompts.push(options); } }));
  page.onLoad();
  page.onShow();
  await flush();
  const act = () => page.onAdvanceOrder({ currentTarget: { dataset: { id: 'order_1' } } });
  act();
  act();
  assert.equal(prompts.length, 1);
  prompts[0].success({ confirm: false });
  assert.equal(writes, 0);
  act();
  page.onHide();
  page.onShow();
  await flush();
  prompts[1].success({ confirm: true });
  assert.equal(writes, 0);
  act();
  prompts[2].success({ confirm: true });
  await flush();
  assert.equal(writes, 1);
  assert.equal(page.data.orders[0].statusLabel, '制作中');
  assert.equal('receiver' in page.data.orders[0], false);
  assert.equal('items' in page.data.orders[0], false);
});

test('退款确认显示订单和金额，审核移出最后一条后重新加载未显示的记录', async () => {
  let calls = 0;
  const prompts = [];
  const page = loadPage('miniprogram/pages/staff-workbench/staff-workbench.js', baseService({
    listRefunds: async () => ++calls === 1
      ? { refunds: [refundSummary()], hasMore: true, nextCursor: 'next' }
      : { refunds: [refundSummary({ refundId: 'refund_2' })] },
    reviewRefund: async () => ({ refund: refundSummary({ version: 2, status: 'PROCESSING' }) })
  }), baseWx({ showModal(options) { prompts.push(options); } }));
  page.setData({ activeTab: 'refunds', refundStatus: 'REQUESTED' });
  page.onLoad();
  page.onShow();
  await flush();
  const approve = () => page.onApproveRefund({ currentTarget: { dataset: { id: 'refund_1' } } });
  approve();
  approve();
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].content.includes('order_1'));
  assert.ok(prompts[0].content.includes('¥12.00'));
  prompts[0].success({ confirm: true });
  await flush();
  assert.equal(calls, 2);
  assert.equal(page.data.refunds[0].refundId, 'refund_2');
  assert.equal(page.data.actionSubmitting, false);
  assert.equal(page.data.refundState, 'success');
});

test.after(() => {
  delete global.wx;
  delete global.Page;
  delete require.cache[require.resolve(staffServicePath)];
});
