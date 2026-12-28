'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const catalog = require('../cloudfunctions/getGoodsList/core');
const migrate = require('../scripts/migrations/goods-migration-core');
const sync = require('../cloudfunctions/syncCart/core');
const order = require('../cloudfunctions/quickOrder/core');

const legacy = {
  _id: 'goods-a', name: '低糖 草莓', desc: '动物奶油', price: 298, buyCount: 10,
  specConfig: {
    size: [{ name: '6寸', price: 0 }, { name: '8寸', price: 40 }],
    filling: ['草莓'], card: ['不需要'], candle: ['无需蜡烛'], mention: ['不需要'],
    packaging: [{ name: '礼盒', price: 0 }, { name: '保冷包', price: 5 }],
    cream: [{ name: '无需增量', price: 0 }, { name: '加奶油', price: 8 }]
  }
};
const spec = { size: '8寸', filling: '草莓', card: '不需要', candle: '无需蜡烛', mention: '不需要', packaging: '保冷包', cream: '加奶油' };

test('legacy goods normalize to cents and searchable DTO', () => {
  const migrated = { ...legacy, ...migrate.normalizeGoods(legacy, 123) };
  const dto = catalog.normalizeGoods(migrated);
  assert.equal(dto.priceCents, 29800);
  assert.equal(dto.specConfig.size[1].priceDeltaCents, 4000);
  assert.equal(migrated.searchText, '低糖 草莓 动物奶油');
});

test('the same fixture prices identically in cart and order', () => {
  const goods = { ...legacy, ...migrate.normalizeGoods(legacy, 123) };
  assert.equal(sync.trustedCartSnapshot(goods, spec, 1).priceCents, 35100);
  assert.equal(order.pricedOrderItem(goods, spec, 1).unitPriceCents, 35100);
});

test('migration is idempotent and reports malformed rows separately', () => {
  const first = migrate.planMigration([legacy, { name: '', price: -1 }], 123);
  assert.equal(first.updateCount, 1);
  assert.equal(first.errorCount, 1);
  const normalized = { ...legacy, ...first.updates[0].patch };
  assert.equal(migrate.planMigration([normalized], 123).updateCount, 0);
  assert.equal(migrate.planMigration([{ ...legacy, specConfig: { ...legacy.specConfig, filling: [] } }], 123).errorCount, 1);
  assert.equal(migrate.planMigration([{ ...legacy, specConfig: { ...legacy.specConfig, size: ['6寸'] } }], 123).errorCount, 1);
});

test('cursor round trips and invalid cursors are rejected', () => {
  const value = catalog.encodeCursor({ _id: 'goods-a', buyCount: 10 });
  assert.deepEqual(catalog.parseQuery({ cursor: value }).cursor, { buyCount: 10, goodsId: 'goods-a' });
  assert.throws(() => catalog.parseQuery({ cursor: 'bad' }), { code: 'INVALID_CURSOR' });
  assert.throws(() => catalog.parseQuery({ pageSize: 51 }), { code: 'INVALID_QUERY' });
  assert.throws(() => catalog.parseQuery({ keyword: 123 }), { code: 'INVALID_QUERY' });
  assert.throws(() => catalog.parseQuery({ category: 'birthday.*' }), { code: 'INVALID_QUERY' });
  assert.throws(() => catalog.parseQuery({ keyword: 'cake\nall' }), { code: 'INVALID_QUERY' });
});

test('catalog DTO rejects legacy prices that cannot be represented exactly in cents', () => {
  assert.throws(
    () => catalog.normalizeGoods({ ...legacy, price: 1.234 }),
    { code: 'GOODS_UNAVAILABLE' }
  );
});

test('catalog DTO marks malformed specification configurations unavailable', () => {
  assert.equal(catalog.normalizeSpecConfig({ ...legacy.specConfig, size: ['6寸'] }), null);
  assert.equal(catalog.normalizeSpecConfig({ ...legacy.specConfig, filling: [{ name: '草莓' }] }), null);
});
