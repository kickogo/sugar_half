'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createFakeCloud, requireWithCloud } = require('../../../test/support/fakeCloud');
const { generateSlots, orderDocumentId } = require('../core');

process.env.WECHAT_PAY_MODE = 'test';
process.env.FEATURE_PAYMENT_ENABLED = 'true';
process.env.ROUTE_ADAPTER = 'test';

const spec = {
  size: 'small', filling: 'berry', card: 'none', candle: 'none',
  mention: 'none', packaging: 'box', cream: 'normal'
};
const specConfig = {
  size: [{ name: 'small', price: 0 }], filling: ['berry'], card: ['none'], candle: ['none'],
  mention: ['none'], packaging: [{ name: 'box', price: 0 }], cream: [{ name: 'normal', price: 0 }]
};

function savedAddress(openid = 'owner-a') {
  return {
    _id: 'address-a', _openid: openid, name: '真实收货人', phone: '13800138000',
    province: '江苏省', city: '苏州市', district: '吴中区', street: '木渎镇', detail: '花样城 101',
    coordinates: null, isDefault: true, version: 1, createdAt: 1, updatedAt: 1
  };
}

function fixture(address = savedAddress()) {
  const cloud = createFakeCloud({
    addresses: [address],
    goods: [{ _id: 'goods-1', name: '蛋糕', priceCents: 10000, status: 1, specConfig }],
    cart: [{ _id: 'cart-1', _openid: 'owner-a', goodsId: 'goods-1', spec, quantity: 1 }],
    orders: [], order_notifications: [], payment_attempts: []
  }, { openid: 'owner-a' });
  return { cloud, service: requireWithCloud(path.resolve(__dirname, '../index.js'), cloud) };
}

function event(overrides = {}) {
  return {
    action: 'create', requestId: 'saved_address_checkout_1', cartItemIds: ['cart-1'],
    fulfillmentType: 'DELIVERY', scheduleSlot: { id: generateSlots(Date.now())[0].id },
    addressId: 'address-a',
    address: {
      name: '伪造收货人', phone: '13900139000', province: '浙江省', city: '杭州市',
      district: '西湖区', street: '', detail: '不应进入订单'
    },
    ...overrides
  };
}

test('saved checkout resolves by owner and persists an immutable address snapshot', async () => {
  const { cloud, service } = fixture();
  const created = await service.main(event());
  assert.equal(created.success, true);
  const [order] = cloud._database.dump('orders');
  assert.equal(order.addressSnapshot.name, '真实收货人');
  assert.equal(order.addressSnapshot.detail, '花样城 101');
  assert.equal(order.addressSnapshot._openid, undefined);
  assert.equal(order.addressSnapshot.addressId, undefined);

  await cloud._database.collection('addresses').doc('address-a').update({
    data: { name: '后来修改', detail: '新地址', version: cloud._database.command.inc(1) }
  });
  assert.equal(cloud._database.dump('orders')[0].addressSnapshot.name, '真实收货人');
  assert.equal(cloud._database.dump('orders')[0].addressSnapshot.detail, '花样城 101');
});

test('saved checkout does not reveal or use another owner address', async () => {
  const { cloud, service } = fixture(savedAddress('owner-b'));
  const result = await service.main(event());
  assert.equal(result.success, false);
  assert.equal(result.code, 'ADDRESS_NOT_FOUND');
  assert.equal(cloud._database.dump('orders').length, 0);
  assert.equal(cloud._database.dump('cart').length, 1);
});

test('checkout idempotency lookup never returns an order owned by another user', async () => {
  const { cloud, service } = fixture();
  const foreignOrderId = orderDocumentId('owner-a', 'saved_address_checkout_1');
  await cloud._database.collection('orders').doc(foreignOrderId).set({ data: {
    _openid: 'owner-b',
    requestId: 'foreign-request',
    addressSnapshot: {
      name: '其他用户', phone: '13700137000', province: '江苏省', city: '南京市',
      district: '鼓楼区', street: '', detail: '不可泄露的地址'
    }
  } });

  const result = await service.main(event());
  assert.equal(result.success, false);
  assert.equal(result.code, 'FORBIDDEN');
  assert.equal(result.data, undefined);
});
