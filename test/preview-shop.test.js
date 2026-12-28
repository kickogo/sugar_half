'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createShop } = require('../preview/mock/shop');
const { goods } = require('../config/goods_data.json');
const { defaultSpec } = require('../miniprogram/utils/goods-spec');
const catalog = require('../miniprogram/services/catalog');
const cart = require('../miniprogram/services/cart');
const orders = require('../miniprogram/services/orders');
const payment = require('../miniprogram/services/payment');
const refund = require('../miniprogram/services/refund');

const now = () => Date.parse('2026-12-30T20:30:00+08:00');

function setup() {
  const shop = createShop({ goods, now });
  const client = {
    cloud: {
      async callFunction({ name, data }) {
        assert.match(name, /^mp_/);
        return { result: shop(name.slice(3), data) };
      }
    }
  };
  return { shop, client };
}

test('离线目录支持分类、搜索、分页、详情和购物车推荐', async () => {
  const { shop, client } = setup();
  const { items } = (await catalog.list({ category: 'birthday', keyword: ' 芒果 ' }, client)).result.data;
  assert.equal(items.length, 1);
  assert.equal(items[0].name, '芒果奶油');
  const { product } = (await catalog.detail(items[0].goodsId, client)).result.data;
  assert.equal(product.priceText, (product.priceCents / 100).toFixed(2));
  assert.equal((await catalog.detail('missing', client)).result.code, 'GOODS_UNAVAILABLE');
  const page = shop('getGoodsList', { pageSize: 2 }).data;
  const more = shop('getGoodsList', { cursor: page.nextCursor }).data;
  assert.equal(page.hasMore, true);
  assert.equal(more.hasMore, false);
  assert.equal(new Set([...page.items, ...more.items].map(row => row.goodsId)).size, goods.length);
  assert.equal((await cart.loadRecommendations(client)).length, 4);
});

test('离线购物车按完整规格合并，规格加价、增减、删除保持会话隔离', async () => {
  const { client } = setup();
  const [item] = await cart.loadItems(client);
  const spec = { ...item.specData, size: item.specConfig.size[1].name };
  const row = { goodsId: item.goodsId, spec, quantity: 2, priceCents: 1 };
  const sync = async change => (await cart.sync({ items: [change] }, client)).data.cartItemId;
  const id = await sync(row);
  assert.notEqual(id, item._id);
  assert.equal(await sync(row), id);
  const added = (await cart.loadItems(client)).find(entry => entry._id === id);
  assert.equal(added.quantity, 4);
  assert.equal(added.priceCents, item.currentBasePriceCents + item.specConfig.size[1].priceDeltaCents);
  assert.equal(await sync({ _id: id, spec, quantity: 99 }), id);
  await assert.rejects(sync(row), { code: 'INVALID_QUANTITY' });
  await assert.rejects(sync({ ...row, spec: {} }), { code: 'INVALID_SPEC' });
  await cart.sync({ deleteId: id }, client);
  await cart.sync({ deleteId: item._id }, client);
  assert.deepEqual(await cart.loadItems(client), []);
  assert.equal((await cart.loadItems(setup().client)).length, 1);
});

test('离线自提只结算指定商品，重复提交不重复下单，可取消未支付订单', async () => {
  const { client, shop } = setup();
  const [product] = await cart.loadRecommendations(client);
  const row = { goodsId: product.goodsId, spec: defaultSpec(product.specConfig), quantity: 2 };
  const id = (await cart.sync({ items: [row] }, client)).data.cartItemId;
  const config = (await orders.getConfig(client)).result.data;
  assert.equal(config.slots[0].label, '2027-01-01 09:00-10:00');
  const intent = {
    requestId: 'checkout_pickup', cartItemIds: [id], fulfillmentType: 'STORE_PICKUP',
    scheduleSlot: { id: config.slots[0].id }, storeConfigVersion: config.storeConfigVersion
  };
  assert.equal((await orders.create({ ...intent, cartItemIds: [id, id] }, client)).result.success, false);
  assert.equal((await orders.create({ ...intent, scheduleSlot: {} }, client)).result.code, 'INVALID_SLOT');
  const { order } = (await orders.create(intent, client)).result.data;
  assert.equal(order.totalPriceCents, product.priceCents * 2);
  assert.equal((await orders.create(intent, client)).result.data.order._id, order._id);
  assert.equal((await cart.loadItems(client)).length, 1);
  assert.equal((await orders.list(null, client)).result.data.orders.length, 2);
  const first = shop('orderService', { action: 'list', pageSize: 1 }).data;
  assert.equal(first.orders[0]._id, order._id);
  assert.equal((await orders.list(first.nextCursor, client)).result.data.orders[0].status, 'FINISHED');
  await orders.operate(order._id, 'cancel', 'event_cancel', client);
  assert.equal((await orders.detail(order._id, client)).result.data.order.status, 'CANCELLED');
  await assert.rejects(payment.payOrder({ client, orderId: order._id }), { code: 'INVALID_ORDER_TRANSITION' });
});

test('离线配送保留报价地址，模拟支付和退款申请不会调用微信支付', async () => {
  const { client } = setup();
  const address = {
    _id: 'example', name: '示例', phone: '13800000000', province: '江苏省', city: '苏州市',
    district: '吴中区', street: '木渎镇', detail: '示例花园'
  };
  const config = (await orders.getConfig(client)).result.data;
  assert.equal(config.capabilities.testPayment && config.capabilities.testDistance, true);
  assert.equal((await orders.quote({}, client)).result.code, 'INVALID_ADDRESS');
  const { route } = (await orders.quote(address, client)).result.data;
  assert.equal(route.deliveryFeeCents, Math.ceil(route.distanceMeters / 1000) * 300);
  const [item] = await cart.loadItems(client);
  const subtotal = item.priceCents;
  item.priceCents = 1;
  route.deliveryFeeCents = 0;
  const { order } = (await orders.create({
    requestId: 'checkout_delivery', fulfillmentType: 'DELIVERY', addressId: address._id, cartItemIds: [item._id],
    scheduleSlot: { id: config.slots[0].id }, storeConfigVersion: config.storeConfigVersion
  }, client)).result.data;
  assert.equal(order.addressSnapshot.detail, address.detail);
  assert.equal(order.totalPriceCents, subtotal + route.roundedKilometers * 300);
  const orderId = order._id;
  let paymentCalled = false;
  client.requestPayment = () => { paymentCalled = true; };
  const result = await payment.payOrder({ client, orderId, requestId: 'payment_demo', requestTimeoutMs: 1 });
  assert.equal(result.state, 'CONFIRMED');
  assert.equal(paymentCalled, false);
  const detail = (await orders.detail(orderId, client)).result.data;
  assert.deepEqual(detail.order.statusHistory.map(event => event.to), ['PENDING_PAY', 'PAID']);
  assert.equal(detail.refund.canRequest, true);
  await refund.requestWholeRefund({ client, orderId, requestId: 'refund_demo' });
  const current = await refund.loadRefund({ client, orderId });
  assert.equal(current.refund.status, 'REQUESTED');
  assert.equal(current.refund.amountCents, order.totalPriceCents);
  assert.equal(current.canRequest, false);
  assert.equal((await orders.list(null, client)).result.data.orders[0].refundStatus, 'REQUESTED');
});
