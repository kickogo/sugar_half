'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createMock } = require('../preview/mock');
const { createCatalog } = require('../preview/mock/catalog');
const { createOperations } = require('../preview/mock/operations');
const { goods } = require('../config/goods_data.json');
const { OFFERS } = require('../backend/club/benefitService/catalog');
const staff = require('../miniprogram/services/staff');
const { formatOrder, formatOrderDetail } = require('../miniprogram/pages/staff-workbench/format');

function setup(merchant = true) {
  const mock = createMock({
    goods: structuredClone(goods), now: () => Date.UTC(2026, 11, 29, 4), offers: OFFERS,
    ...(merchant ? { createCatalog, createOperations } : {})
  });
  const client = { cloud: { callFunction: async request => mock(request) } };
  const order = (action, fields, scene) => mock({ name: 'mp_orderService', data: { action, ...fields } }, scene).result;
  const report = () => mock({ name: 'mp_benefitService', data: { action: 'ops.insights', days: 7 } }).result.data.current;
  const checkout = address => {
    const params = {
      cartItemIds: mock({ name: 'mp_getCartList' }).result.data.map(row => row._id),
      fulfillmentType: address ? 'DELIVERY' : 'STORE_PICKUP', scheduleSlot: order('getConfig').data.slots[0],
      club: { benefitId: '', useBalance: false }, address
    };
    params.club.expectedTotalCents = order('club.quote', params).data.totalPriceCents;
    return order('create', { ...params, requestId: 'checkout-1' }).data.order._id;
  };
  return { client, order, report, checkout };
}

test('原生商家工作台首次打开提供一笔练习单，接单自提不影响营业额或顾客购物车', async () => {
  const { client, order, report, checkout } = setup();
  const before = report();
  assert.equal(order('list').data.orders.length, 1);
  assert.deepEqual(order('staff.orderList', {}, 'empty').data.orders, []);
  assert.equal(order('list').data.orders.length, 1);
  const { orders: [row] } = await staff.listOrders({ client, status: 'PAID' });
  assert.match(row.itemSummary, /演示单/);
  assert.equal(formatOrder(row).canAdvance, true);
  const orderId = row.orderId;
  let current = await staff.getOrderDetail({ client, orderId });
  const initial = { client, orderId, requestId: 'staff-1', expectedVersion: row.version };
  for (const [index, status] of ['BAKING', 'READY_FOR_PICKUP', 'FINISHED'].entries()) {
    const result = await staff.advanceOrder({ client, orderId, requestId: 'staff-' + (index + 1), expectedVersion: current.version });
    assert.equal(result.idempotent, false);
    assert.equal(result.order.status, status);
    assert.equal(result.order.version, current.version + 1);
    assert.equal(order('detail', { orderId }).data.order.status, status);
    current = result.order;
  }
  const replay = await staff.advanceOrder(initial);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.order.status, 'BAKING');
  assert.equal(formatOrder(current).canAdvance, false);
  assert.equal(order('detail', { orderId }).data.order.statusHistory.length, 5);
  assert.equal((await staff.listOrders({ client, status: 'PAID' })).orders.length, 0);
  assert.deepEqual(report(), before);
  assert.ok(checkout());
});

test('顾客配送单付款后才能制作，详情展示收件信息，列表不泄漏收件信息，完成不重复计收入', async () => {
  const { client, order, report, checkout } = setup();
  const address = { name: '演示顾客', phone: '13800000000', province: '江苏', city: '苏州', district: '吴中', detail: '示例路一号' };
  const orderId = checkout(address);
  const advance = (expectedVersion, requestId) => staff.advanceOrder({ client, orderId, requestId, expectedVersion });
  const pending = await staff.getOrderDetail({ client, orderId });
  await assert.rejects(advance(pending.version, 'unpaid'), { code: 'STAFF_ORDER_STATE_CONFLICT' });
  assert.equal(order('payment.create', { orderId }).data.state, 'CONFIRMED');
  const before = report();
  const page = await staff.listOrders({ client, pageSize: 1 });
  assert.equal(page.orders[0].orderId, orderId);
  assert.equal(JSON.stringify(page).includes(address.phone), false);
  assert.equal(page.orders[0].items, undefined);
  assert.equal((await staff.listOrders({ client, cursor: page.nextCursor })).orders.length, 1);
  await assert.rejects(staff.listOrders({ client, cursor: page.nextCursor, status: 'PAID' }), { code: 'INVALID_CURSOR' });
  const detail = formatOrderDetail(await staff.getOrderDetail({ client, orderId }));
  assert.equal(detail.receiverPhone, address.phone);
  assert.ok(detail.receiverAddress.includes(address.detail));
  assert.ok(detail.items[0].specText);
  const version = detail.version;
  assert.equal((await advance(version, 'accept')).order.status, 'BAKING');
  await assert.rejects(advance(version, 'stale'), { code: 'STAFF_ORDER_STATE_CONFLICT' });
  assert.equal((await advance(version + 1, 'send')).order.status, 'SHIPPING');
  assert.equal(order('detail', { orderId }).data.order.status, 'SHIPPING');
  assert.equal((await advance(version + 2, 'done')).order.status, 'FINISHED');
  assert.equal(order('payment.query', { orderId }).data.state, 'CONFIRMED');
  assert.deepEqual(report(), before);
});

test('退款申请暂停履约，拒绝伪造角色、指定目标状态及不支持的管理操作', async () => {
  const { client, order, checkout } = setup();
  const orderId = checkout();
  order('payment.create', { orderId });
  const params = { orderId, requestId: 'staff-1', expectedVersion: (await staff.getOrderDetail({ client, orderId })).version };
  assert.equal(order('staff.orderList', { role: 'admin' }).code, 'STAFF_FORBIDDEN');
  assert.equal(order('staff.orderAdvance', { ...params, nextStatus: 'FINISHED' }).code, 'INVALID_ARGUMENT');
  assert.equal(order('staff.orderAdvance', params, 'empty').code, 'PREVIEW_EMPTY');
  assert.throws(() => order('staff.orderAdvance', params, 'error'), /模拟加载失败/);
  assert.equal(order('refund.request', { orderId }).success, true);
  const detail = await staff.getOrderDetail({ client, orderId });
  assert.equal(formatOrder(detail).canAdvance, false);
  assert.equal(order('staff.orderAdvance', { ...params, expectedVersion: detail.version }).code, 'STAFF_ORDER_STATE_CONFLICT');
  assert.equal(order('staff.cancel', { orderId }).code, 'UNSUPPORTED');
  await assert.rejects(staff.listRefunds({ client }), { code: 'REFUND_DISABLED' });
  for (const action of ['refund.review', 'refund.retry', 'refund.query']) assert.equal(order(action, { orderId }).code, 'REFUND_DISABLED');
  const customer = setup(false);
  assert.equal((await staff.getCapabilities({ client: customer.client })).canUseStaffWorkbench, false);
  for (const action of ['staff.orderList', 'staff.orderDetail', 'staff.orderAdvance', 'refund.staffList']) {
    assert.equal(customer.order(action, params).code, 'STAFF_FORBIDDEN');
  }
});
