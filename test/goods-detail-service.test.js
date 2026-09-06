'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createFakeCloud, requireWithCloud } = require('./support/fakeCloud');

const servicePath = path.join(__dirname, '../cloudfunctions/getGoodsDetail/index.js');

function specConfig() {
  return {
    size: [{ name: 'small', priceDeltaCents: 0 }], filling: ['berry'], card: ['none'], candle: ['none'],
    mention: ['none'], packaging: [{ name: 'box', priceDeltaCents: 100 }], cream: [{ name: 'standard', priceDeltaCents: 0 }]
  };
}

function goods(overrides = {}) {
  return { _id: 'goods-1', name: 'Cake', priceCents: 1000, imageUrl: 'cloud://env.product-images/main.jpg', detailImageUrls: ['one', '', 'two', 'three'], desc: '', category: 'birthday', status: 1, specConfig: specConfig(), ...overrides };
}

function handlerFor(rows) {
  const cloud = createFakeCloud({ goods: rows });
  return requireWithCloud(servicePath, cloud)._test.createHandler(cloud._database);
}

test('public detail returns only an on-shelf product and caps detail images', async () => {
  const handler = handlerFor([goods()]);
  const result = await handler({ goodsId: 'goods-1' });
  assert.equal(result.success, true);
  assert.deepEqual(result.data.product.detailImageUrls, ['one', 'two']);
  assert.equal(result.data.product.status, undefined);
  assert.equal(result.data.product.version, undefined);

  const unavailable = await handlerFor([goods({ status: 0 })])({ goodsId: 'goods-1' });
  assert.equal(unavailable.success, false);
  assert.equal(unavailable.code, 'GOODS_UNAVAILABLE');
});

test('public detail rejects malformed contracts and extra request fields', async () => {
  const malformed = await handlerFor([goods({ specConfig: { ...specConfig(), extra: ['x'] } })])({ goodsId: 'goods-1' });
  assert.equal(malformed.success, false);
  assert.equal(malformed.code, 'GOODS_UNAVAILABLE');

  const forged = await handlerFor([goods()])({ goodsId: 'goods-1', status: 0 });
  assert.equal(forged.success, false);
  assert.equal(forged.code, 'INVALID_ARGUMENT');

  const controlCharacter = await handlerFor([goods()])({ goodsId: 'goods-1\n' });
  assert.equal(controlCharacter.success, false);
  assert.equal(controlCharacter.code, 'INVALID_ARGUMENT');

  const lossyLegacyPrice = await handlerFor([goods({ priceCents: undefined, price: 1.234 })])({ goodsId: 'goods-1' });
  assert.equal(lossyLegacyPrice.success, false);
  assert.equal(lossyLegacyPrice.code, 'GOODS_UNAVAILABLE');
});
