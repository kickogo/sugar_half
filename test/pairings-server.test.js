'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { isBuiltin } = require('node:module');
const { assemble } = require('../scripts/build-catalog');
const { createDb } = require('./helpers/club-db');
const { cakeSpec } = require('../miniprogram/utils/catalog-maintenance');

const bundles = assemble();

// 调用组装后的独立函数包。仅替换微信身份、环境变量与数据库传输。
function api(db, name, openid = 'me', clubEnabled = true) {
  const files = bundles.get('mp_' + name);
  const cache = new Map([['mini-sdk.js', {
    init() {}, database: () => db, protect: handler => handler, getWXContext: () => ({ OPENID: openid })
  }]]);
  const env = { MP_CLUB_ENABLED: String(clubEnabled) };
  function load(id) {
    if (isBuiltin(id)) return require(id);
    const file = id.replace(/^\.\//, '') + (id.endsWith('.js') ? '' : '.js');
    if (cache.has(file)) return cache.get(file);
    assert.ok(files.has(file), file);
    const mod = { exports: {} };
    const execute = vm.compileFunction(files.get(file), ['require', 'module', 'exports', 'process', 'console'], { filename: file });
    execute(load, mod, mod.exports, { env }, { log() {}, error() {} });
    cache.set(file, mod.exports);
    return mod.exports;
  }
  return load('index').main;
}

const cake = (_id, extra = {}) => ({
  _id, name: _id + ' 蛋糕', category: 'birthday', priceCents: 12300, status: 1,
  buyCount: 0, specConfig: cakeSpec(), ...extra
});
const roles = [{ _openid: 'manager', role: 'admin' }, { _openid: 'owner', role: 'super_admin' }];
const get = { action: 'getPairings' };
const save = (config, expectedVersion = 0) => ({ action: 'savePairings', expectedVersion, config });
const rule = (goodsId, category = '') => ({ goodsId, category });
const config = { enabled: true, limit: 4, rules: [rule('b', 'kids'), rule('a')] };
const scene = { scene: 'cart' };
const ids = response => response.data.map(row => row.goodsId);
const admin = (db, who = 'manager') => api(db, 'catalogAdminService', who);
const recommend = (db, who, enabled) => api(db, 'getRecommendGoods', who, enabled);
const order = (goodsId, createdAt, extra = {}) => ({
  _id: String(createdAt), _openid: 'me', status: 'FINISHED', refundStatus: 'NONE',
  items: [{ goodsId, quantity: 1 }], createdAt, ...extra
});

test('推荐配置独立于门店履约版本，两端保存互斥，不可覆盖新版本', async () => {
  const primary = { _id: 'primary', version: 41 };
  const db = createDb({ roles, store_configs: [primary], goods: [cake('a'), cake('b')] });
  const first = await admin(db)(get);
  assert.deepEqual(first.data, { version: 0, config: { enabled: true, limit: 3, rules: [] }, names: {} });
  const results = await Promise.all([admin(db)(save(config)), admin(db, 'owner')(save(config))]);
  assert.deepEqual(results.map(r => r.code || 'OK').sort(), ['OK', 'VERSION_CONFLICT']);
  const read = await admin(db)({ ...get, userInfo: {}, tcbContext: {} });
  assert.deepEqual(read.data, { version: 1, config, names: { a: 'a 蛋糕', b: 'b 蛋糕' } });
  assert.equal((await admin(db)(save(config))).code, 'VERSION_CONFLICT');
  assert.equal((await admin(db)(save({ ...config, enabled: false }, 1))).data.version, 2);
  assert.deepEqual(db.rows('store_configs').find(row => row._id === 'primary'), primary);
  assert.deepEqual((await recommend(db)(scene)).data, []);
  const legacy = await recommend(db)();
  assert.equal(legacy.data.length, 2);
  assert.deepEqual(legacy.sections.hotProducts, legacy.data);
});

test('拒绝伪造身份、越权、非法规则或新增已下架的搭配，已存规则可保留', async () => {
  const db = createDb({ roles, goods: [cake('a'), cake('b'), cake('gone', { archived: true })] });
  for (const event of [get, save(config)]) {
    assert.equal((await admin(db, 'customer')(event)).code, 'STAFF_FORBIDDEN');
    assert.equal((await admin(db)({ ...event, role: 'admin' })).code, 'STAFF_FORBIDDEN');
  }
  assert.equal((await recommend(db, '')(scene)).code, 'UNAUTHENTICATED');
  assert.equal((await recommend(db)({ ...scene, _openid: 'another' })).code, 'INVALID_QUERY');
  for (const bad of [{ limit: 9 }, { rules: [rule('a', 'other')] }, { rules: [rule('a'), rule('a')] }, { arbitrary: true }]) {
    assert.equal((await admin(db)(save({ ...config, ...bad }))).code, 'INVALID_ARGUMENT');
  }
  assert.equal((await admin(db)(save(config, -1))).code, 'INVALID_ARGUMENT');
  assert.equal((await admin(db)(save({ ...config, rules: [rule('gone')] }))).code, 'GOODS_NOT_FOUND');
  assert.equal(db.rows('store_configs').length, 0);
  assert.equal((await admin(db)(save(config))).success, true);
  db.rows('goods')[0].status = 0;
  assert.equal((await admin(db)(save({ ...config, rules: [rule('a', 'birthday')] }, 1))).code, 'GOODS_NOT_FOUND');
  const result = await admin(db)(save({ ...config, enabled: false }, 1));
  assert.deepEqual(result.data.names, { b: 'b 蛋糕' });
});

test('购物车按本人商品分类触发搭配，规则优先于加价购、常购与热销，返回双层公开规格', async () => {
  const db = createDb({
    roles, goods: [
      cake('cart', { category: 'kids' }), cake('a', { secret: 'private' }), cake('b'),
      cake('hot', { buyCount: 800 }), cake('usual'), cake('promo', { addonEnabled: true, addonPriceCents: 800 }),
      cake('no-spec', { buyCount: 900, specConfig: null }), cake('archived', { buyCount: 1200, archived: true })
    ],
    orders: [order('usual', 1), order('hot', 2, { _openid: 'other' })],
    cart: [{ _openid: 'me', goodsId: 'cart' }, { _openid: 'other', goodsId: 'a' }]
  });
  await admin(db)(save(config));
  const response = await recommend(db)(scene);
  assert.deepEqual(ids(response), ['a', 'b', 'promo', 'usual']);
  assert.deepEqual(response.data[0].specConfig.filling2, cakeSpec().filling2);
  assert.equal(response.data[2].addonPriceCents, 800);
  assert.equal(response.data[2].priceCents, 12300);
  for (const item of response.data) {
    for (const field of ['secret', '_openid', 'dto', 'buyCount', 'addonEnabled', 'config']) assert.ok(!(field in item));
  }
  const disabled = await recommend(db, 'me', false)(scene);
  assert.deepEqual(ids(disabled), ['a', 'b', 'usual', 'hot']);
  const other = await recommend(db, 'other')(scene);
  assert.ok(!ids(other).includes('b'));
  assert.ok(!ids(other).includes('a'));
  db.rows('goods').find(row => row._id === 'a').status = 0;
  assert.deepEqual(ids(await recommend(db)(scene)), ['b', 'promo', 'usual', 'hot']);
});

test('推荐只参考本人最近二十笔有效购买，排除测试、退款、未付及他人订单，并补查常购分类', async () => {
  const hot = Array.from({ length: 20 }, (_, i) => cake('hot-' + i, { buyCount: 300 - i }));
  const db = createDb({
    goods: [...hot, cake('favorite', { category: 'kids' }), cake('similar', { category: 'kids', buyCount: 2 })],
    orders: [
      order('hot-1', 0), order('hot-1', 1), order('favorite', 2, { paymentMode: 'production', refundStatus: 'REJECTED' }),
      ...Array.from({ length: 19 }, (_, i) => order('off-shelf', i + 3)),
      order('hot-0', 22, { refundStatus: 'SUCCEEDED' }), order('hot-0', 23, { paymentMode: 'test' }),
      order('hot-0', 24, { status: 'PENDING_PAY' }), order('hot-0', 25, { _openid: 'other' }),
      order('hot-0', 26, { refundStatus: 'REQUESTED' }), order('hot-0', 27, { demo: true })
    ]
  });
  assert.deepEqual(ids(await recommend(db)(scene)), ['favorite', 'similar', 'hot-0']);
});

test('同销量旧商品规格失效时继续按商品 ID 翻页，补齐常购分类与全店热销', async () => {
  const broken = Array.from({ length: 24 }, (_, i) =>
    cake('bad-' + i, { category: 'kids', buyCount: 100, specConfig: null }));
  const db = createDb({
    goods: [...broken, cake('hot', { buyCount: 99 }), cake('next', { buyCount: 98 }),
      cake('favorite', { category: 'kids' }), cake('similar', { category: 'kids', buyCount: 1 })]
  });
  assert.deepEqual(ids(await recommend(db)(scene)), ['hot', 'next', 'similar']);
  db.rows('orders').push(order('favorite', 1));
  assert.deepEqual(ids(await recommend(db)(scene)), ['favorite', 'similar', 'hot']);
});

test('旧商品仅接受可用于购物车的 ID 和价格，缺少分价时兼容有效数字元价', async () => {
  const db = createDb({ goods: [
    cake(' invalid ', { buyCount: 100 }), cake('empty', { priceCents: null, price: null, buyCount: 99 }),
    cake('text', { priceCents: null, price: '99', buyCount: 98 }),
    cake('lossy', { priceCents: null, price: 12.345, buyCount: 97 }),
    cake('invalid-cents', { priceCents: 1.5, price: 10, buyCount: 96 }),
    cake('legacy', { priceCents: undefined, price: 12.34, buyCount: 90 }), cake('current')
  ] });
  const response = await recommend(db)(scene);
  assert.deepEqual(ids(response), ['legacy', 'current']);
  assert.equal(response.data[0].priceCents, 1234);
});

test('大量退款及测试订单时最多查五页，保留第 100 笔的偏好并按销量补位', async () => {
  const db = createDb({
    goods: [cake('hot', { buyCount: 100 }), cake('popular', { buyCount: 50 }), cake('recent'), cake('old')],
    orders: [
      order('old', 1), order('recent', 2),
      ...Array.from({ length: 99 }, (_, i) => order('old', i + 3, i % 2
        ? { refundStatus: 'SUCCEEDED' } : { paymentMode: 'test' }))
    ]
  });
  let pages = 0;
  const collection = db.collection;
  db.collection = name => {
    if (name === 'orders') pages++;
    return collection(name);
  };
  assert.deepEqual(ids(await recommend(db)(scene)), ['recent', 'hot', 'popular']);
  assert.equal(pages, 5);
});

test('仅结算允许的前二十款活动有加价购价，空车、关闭活动、错误价格不显示活动价', async () => {
  const goods = Array.from({ length: 21 }, (_, i) => cake('p' + (100 + i), { addonEnabled: true, addonPriceCents: 100 }));
  goods[0].addonPriceCents = goods[0].priceCents;
  const db = createDb({ roles, goods, cart: [{ _openid: 'me', goodsId: 'p101' }] });
  await admin(db)(save({ enabled: true, limit: 3, rules: [rule('p120'), rule('p100'), rule('p102')] }));
  const prices = async enabled => (await recommend(db, 'me', enabled)(scene)).data.map(row => row.addonPriceCents);
  assert.deepEqual(await prices(true), [undefined, undefined, 100]);
  assert.deepEqual(await prices(false), [undefined, undefined, undefined]);
  db.rows('cart').pop();
  assert.deepEqual(await prices(true), [undefined, undefined, undefined]);
});
