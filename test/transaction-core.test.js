'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const syncCore = require('../cloudfunctions/syncCart/core');
const orderCore = require('../cloudfunctions/quickOrder/core');

const specConfig = {
  size: [{ name: '6寸', price: 0 }, { name: '8寸', price: 40 }],
  filling: ['草莓'],
  card: ['不需要'],
  candle: ['无需蜡烛'],
  mention: ['不需要'],
  packaging: [{ name: '礼盒', price: 0 }, { name: '保冷包', price: 5 }],
  cream: [{ name: '无需增量', price: 0 }, { name: '加奶油1份', price: 8 }]
};

const validSpec = {
  size: '8寸',
  filling: '草莓',
  card: '不需要',
  candle: '无需蜡烛',
  mention: '不需要',
  packaging: '保冷包',
  cream: '加奶油1份'
};

test('quantity only accepts bounded positive integers', () => {
  for (const value of [0, -1, 1.5, NaN, Infinity, 100, '1']) {
    assert.throws(() => syncCore.validateQuantity(value), { code: 'INVALID_QUANTITY' });
  }
  assert.equal(syncCore.validateQuantity(1), 1);
  assert.equal(syncCore.validateQuantity(99), 99);
});

test('structured and legacy specs normalize to the same trusted price', () => {
  const goods = { _id: 'goods-1', name: '蛋糕', price: 298, specConfig };
  const legacy = syncCore.formatSpec(validSpec);
  const fromObject = syncCore.trustedCartSnapshot(goods, validSpec, 2);
  const fromLegacy = syncCore.trustedCartSnapshot(goods, legacy, 2);
  assert.deepEqual(fromLegacy.spec, fromObject.spec);
  assert.equal(fromObject.priceCents, 35100);
  assert.equal(fromObject.price, 351);
});

test('unknown or incomplete specs are rejected', () => {
  const goods = { _id: 'goods-1', name: '蛋糕', price: 298, specConfig };
  assert.throws(
    () => syncCore.trustedCartSnapshot(goods, { ...validSpec, filling: '不存在' }, 1),
    { code: 'INVALID_SPEC' }
  );
  assert.throws(() => syncCore.trustedCartSnapshot(goods, { size: '8寸' }, 1), { code: 'INVALID_SPEC' });
  assert.throws(
    () => syncCore.trustedCartSnapshot(goods, { ...validSpec, clientPrice: 0.01 }, 1),
    { code: 'INVALID_SPEC' }
  );
});

test('order pricing is derived from the current goods record', () => {
  const goods = { _id: 'goods-1', name: '蛋糕', price: 298, specConfig };
  const item = orderCore.pricedOrderItem(goods, validSpec, 2);
  assert.equal(item.unitPriceCents, 35100);
  assert.equal(item.unitPrice, 351);
});

test('request ids have a strict bounded format', () => {
  assert.equal(orderCore.validateRequestId('checkout_abc123'), 'checkout_abc123');
  for (const value of ['', 'short', '含中文的请求标识', 'x'.repeat(65)]) {
    assert.throws(() => orderCore.validateRequestId(value), { code: 'INVALID_REQUEST_ID' });
  }
});

test('document ids reject blank or padded values', () => {
  for (const value of ['', '   ', ' cart-a', 'cart-a ']) {
    assert.throws(() => syncCore.validateId(value, '购物车记录'), { code: 'INVALID_ARGUMENT' });
    assert.throws(() => orderCore.validateId(value, '购物车记录'), { code: 'INVALID_ARGUMENT' });
  }
  assert.equal(syncCore.validateId('cart-a', '购物车记录'), 'cart-a');
});
