'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatOrder, formatTime } = require('../miniprogram/utils/order-view');

test('订单按北京时间展示，使用各行价格与数量，合计始终以订单快照为准', () => {
  const order = formatOrder({
    createdAt: Date.parse('2026-12-28T16:05:00Z'), fulfillmentType: 'DELIVERY', status: 'PAID',
    totalPriceCents: 99500, subtotalCents: 98300, deliveryFeeCents: 1200,
    items: [
      { goodsId: 'a', name: '蓝莓多多', quantity: 2, unitPriceCents: 32800, spec: { size: '6寸', filling: '草莓' } },
      { goodsId: 'a', name: '蓝莓多多', quantity: 1, unitPriceCents: 33800, specText: '加奶油' }
    ]
  });
  assert.equal(order.createdText, '2026-12-29 00:05');
  assert.equal(order.statusText, '已支付');
  assert.equal(order.fulfillmentText, '同城配送');
  assert.equal(order.countText, '共 3 件');
  assert.notEqual(order.items[0].lineKey, order.items[1].lineKey);
  assert.equal(order.items[0].unitText, '328.00');
  assert.equal(order.items[0].lineText, '656.00');
  assert.equal(order.items[0].specLabel, '6寸 · 草莓');
  assert.equal(order.items[1].specLabel, '加奶油');
  assert.equal(order.deliveryFeeText, '12.00');
  assert.equal(order.totalText, '995.00');
});

test('历史订单缺失金额和取货方式时不显示零元或默认自提', () => {
  const order = formatOrder({ items: [{ name: '历史商品' }] });
  assert.equal(order.totalText, '--');
  assert.equal(order.items[0].lineText, '--');
  assert.equal(order.fulfillmentText, '取货方式未记录');
  assert.equal(order.countText, '');
  assert.equal(formatTime('invalid'), '');
  assert.equal(formatOrder({ totalPriceCents: 0 }).totalText, '0.00');
});

function mount(t, response) {
  const file = require.resolve('../miniprogram/pages/orders/orders');
  const calls = [];
  let page;
  global.Page = definition => {
    page = { ...definition, setData(patch) { Object.assign(this.data, patch); } };
  };
  global.wx = {
    cloud: {
      async callFunction(request) {
        assert.equal(request.name, 'mp_orderService');
        assert.equal(request.data.action, 'list');
        calls.push(request.data.cursor);
        return { result: { success: true, data: await response(calls.length) } };
      }
    }
  };
  delete require.cache[file];
  require(file);
  t.after(() => { delete global.Page; delete global.wx; delete require.cache[file]; });
  return { page, calls, filter: filter => page.onFilter({ currentTarget: { dataset: { filter } } }) };
}

test('订单切换筛选沿用已加载记录，翻页防连点、去重，付款与退款状态独立', async t => {
  const active = { _id: 'a', status: 'PAID' };
  const done = { _id: 'b', status: 'FINISHED' };
  const { page, calls, filter } = mount(t, n => n === 1
    ? { orders: [active], hasMore: true, nextCursor: 'next' }
    : { orders: [{ ...active, refundStatus: 'REQUESTED' }, done], hasMore: false });
  const first = page.onShow();
  page.onReachBottom();
  await first;
  filter('refund');
  assert.equal(page.data.visibleOrders.length, 0);
  assert.equal(page.data.hasMore, true);
  const more = page.onReachBottom();
  page.onReachBottom();
  await more;
  assert.equal(page.data.orders.length, 2);
  assert.equal(page.data.visibleOrders[0].refundText, '退款待审核');
  assert.equal(page.data.visibleOrders[0].statusText, '已支付');
  filter('done');
  assert.deepEqual(page.data.visibleOrders.map(row => row._id), ['b']);
  filter('active');
  assert.deepEqual(page.data.visibleOrders.map(row => row._id), ['a']);
  assert.deepEqual(calls, [null, 'next']);
});

test('分页失败保留可见订单，重试从失败游标继续，错误响应不能冒充空订单', async t => {
  const { page, calls } = mount(t, n => {
    if (n === 1) return { orders: [{ _id: 'a' }], hasMore: true, nextCursor: 'c' };
    if (n === 2) return { orders: [], hasMore: true, nextCursor: 'c' };
    if (n === 3) return { orders: [{ _id: 'b' }], hasMore: false };
    return {};
  });
  await page.onShow();
  await page.onLoadMore();
  assert.match(page.data.error, /更多订单加载失败/);
  assert.equal(page.data.orders.length, 1);
  await page.onRetry();
  assert.equal(page.data.orders.length, 2);
  assert.equal(page.data.error, '');
  assert.deepEqual(calls, [null, 'c', 'c']);
  await page.onShow();
  assert.match(page.data.error, /订单加载失败/);
});

test('订单搜索按商品和订单号过滤，查询保留至切换历史、清空和加载更多', async t => {
  const orders = [
    { _id: 'OD-01', status: 'PAID', items: [{ name: '樱桃' }, { name: '抹茶' }] },
    { _id: 'OD-02', status: 'FINISHED', items: [{ name: '蛋糕' }] },
    { _id: 'OD-03', status: 'REFUND_REQUESTED' }
  ];
  const { page, filter } = mount(t, n => n === 1
    ? { orders, hasMore: true, nextCursor:'p2' }
    : { orders:[{ _id:'OD-04', status:'CANCELLED', items:[{ name:'抹茶' }] }], hasMore:false });
  const ids = () => page.data.visibleOrders.map(row => row._id);
  await page.onShow();
  assert.deepEqual(ids(), ['OD-01', 'OD-03']);
  page.onSearch({ detail: { value: ' 抹茶 ' } });
  assert.deepEqual(ids(), ['OD-01']);
  page.onToggleFilters();
  filter('history');
  assert.equal(page.data.filtering, false);
  assert.deepEqual(ids(), []);
  await page.onLoadMore();
  assert.deepEqual(ids(), ['OD-04']);
  page.onSearch({ detail: { value: 'od-02' } });
  assert.deepEqual(ids(), ['OD-02']);
  page.onClear();
  assert.deepEqual(ids(), ['OD-02','OD-04']);
});
