'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMock } = require('../preview/mock');
const { createCatalog } = require('../preview/mock/catalog');
const { createStore } = require('../preview/desktop/store');
const { goods: seed } = require('../config/goods_data.json');
const { OFFERS } = require('../backend/club/benefitService/catalog');
const { defaultSpec } = require('../miniprogram/utils/goods-spec');
const { subtotalCents } = require('../miniprogram/services/cart');

function fixture(offers) {
  const goods = structuredClone(seed);
  const now = () => Date.UTC(2026, 11, 29);
  const mock = createMock({ goods, now, createCatalog, offers });
  const call = (name, data, scene) => mock({ name: 'mp_' + name, data }, scene).result;
  const admin = (action, params, scene) => call('catalogAdminService', { action, ...params }, scene);
  const order = (action, params) => call('orderService', { action, ...params });
  const [line] = call('getCartList').data;
  const intent = {
    requestId: 'checkout-1', cartItemIds: [line._id], fulfillmentType: 'STORE_PICKUP',
    scheduleSlot: order('getConfig').data.slots[0], club: { benefitId: '', useBalance: false }
  };
  const product = {
    name: ' 青柠乳酪 ', priceCents: 12800, imageUrl: 'cloud://preview/product-images/lime.jpg',
    detailImageUrls: ['data:image/webp;base64,YWJj'], category: 'birthday', desc: '清爽 Lime',
    isRecommend: true, addonEnabled: false, addonPriceCents: null, specConfig: structuredClone(line.specConfig)
  };
  return { goods, call, admin, line, product, order, intent };
}

test('商家商品和顾客共享数据，新增默认下架，上架后可检索和加购，归档立即隐藏', () => {
  const { goods, call, admin, product } = fixture();
  const result = admin('create', { product });
  assert.equal(result.success, true);
  const { goodsId, version, status } = result.data;
  assert.deepEqual([version, status], [1, 0]);
  const stored = goods.find(row => row._id === goodsId);
  assert.equal(stored.name, '青柠乳酪');
  product.specConfig.card.pop();
  assert.notDeepEqual(stored.specConfig.card, product.specConfig.card);
  assert.equal(call('getGoodsDetail', { goodsId }).code, 'GOODS_UNAVAILABLE');
  assert.equal(admin('list', { status: 0, keyword: ' LIME ' }).data.items[0].goodsId, goodsId);
  assert.equal(admin('setStatus', { goodsId, expectedVersion: version, status: 1 }).data.version, 2);
  assert.equal(call('getGoodsList', { keyword: 'lime' }).data.items[0].name, '青柠乳酪');
  const item = { goodsId, quantity: 1, spec: defaultSpec(stored.specConfig) };
  assert.equal(call('syncCart', { items: [item] }).success, true);
  stored.archived = true;
  assert.equal(admin('get', { goodsId }).code, 'GOODS_NOT_FOUND');
  assert.equal(admin('list', { keyword: 'lime' }).data.items.length, 0);
  assert.equal(call('getGoodsList', { keyword: 'lime' }).data.items.length, 0);
  assert.equal(call('getGoodsDetail', { goodsId }).code, 'GOODS_UNAVAILABLE');
  assert.equal(call('syncCart', { items: [item] }).code, 'GOODS_OFF_SHELF');
});

test('管理查询分页和版本检查，拒绝覆盖系统字段和外部图片，失败不写入', () => {
  const { goods, admin, line, product } = fixture();
  const { goodsId } = line;
  const first = admin('list', { pageSize: 2 }).data;
  const more = admin('list', { cursor: first.nextCursor }).data;
  assert.equal(new Set([...first.items, ...more.items].map(row => row.goodsId)).size, goods.length);
  assert.equal(admin('list', { status: 0, cursor: first.nextCursor }).code, 'INVALID_CURSOR');
  const update = change => admin('update', { goodsId, product: { ...product, ...change }, expectedVersion: 1 });
  const before = structuredClone(goods);
  assert.equal(update({ version: 2 }).code, 'INVALID_PRODUCT');
  assert.equal(update({ imageUrl: 'https://example.org/image.jpg' }).code, 'INVALID_IMAGE');
  assert.equal(update({ specConfig: {} }).code, 'INVALID_SPEC');
  assert.equal(update({ addonEnabled: true }).code, 'INVALID_PRICE');
  assert.deepEqual(goods, before);
  assert.equal(update({}).data.version, 2);
  assert.equal(update({ name: '另一台设备的编辑' }).code, 'VERSION_CONFLICT');
  assert.equal(admin('setStatus', { goodsId, expectedVersion: 1, status: 0 }).code, 'VERSION_CONFLICT');
  const snapshot = admin('get', { goodsId }).data.product;
  snapshot.name = '临时名称';
  assert.equal(admin('get', { goodsId }).data.product.name, '青柠乳酪');
});

test('未注入管理功能的顾客预览、空场景、异常场景都不能写入商品', () => {
  const { goods, admin, product } = fixture();
  const customer = createMock({ goods });
  const before = structuredClone(goods);
  assert.throws(() => customer({ name: 'mp_catalogAdminService', data: { action: 'create', product } }), /未配置模拟接口/);
  assert.equal(admin('list', {}, 'empty').data.items.length, 0);
  assert.equal(admin('create', { product }, 'empty').code, 'PREVIEW_EMPTY');
  assert.throws(() => admin('create', { product }, 'error'), /模拟加载失败/);
  assert.deepEqual(goods, before);
});

test('电脑端带图批量导入整批保存，手机端读取上架与回收站状态', async () => {
  const store = createStore(seed);
  const phone = createMock({ goods: store.goods, createCatalog });
  const detail = goodsId => phone({ name: 'mp_getGoodsDetail', data: { goodsId } }).result;
  const manage = goodsId => phone({ name: 'mp_catalogAdminService', data: { action: 'get', goodsId } }).result;
  const { product } = fixture();
  const imageUrl = 'data:image/jpeg;base64,YWJj';
  const create = name => ({ action: 'create', product: { ...product, imageUrl, name } });
  const before = store.products();
  await assert.rejects(store.mutate([create('芝士'), create('')]));
  assert.deepEqual(store.products(), before);
  const [first, second] = await store.mutate([create('芝士'), create('香柠')]);
  const { goodsId } = first.data;
  const initial = manage(goodsId).data.product;
  assert.equal(initial.status, 0);
  assert.equal(store.resolve(initial.imageUrl), imageUrl);
  assert.equal(store.resolve(initial.detailImageUrls[0]), product.detailImageUrls[0]);
  assert.equal(manage(second.data.goodsId).data.product.name, '香柠');
  await store.mutate([{ action: 'setStatus', goodsId, expectedVersion: 1, status: 1 }]);
  assert.equal(detail(goodsId).data.product.name, '芝士');
  await store.mutate([{ action: 'archive', goodsId, expectedVersion: 2 }]);
  assert.equal(manage(goodsId).code, 'GOODS_NOT_FOUND');
  assert.equal(detail(goodsId).code, 'GOODS_UNAVAILABLE');
  await store.mutate([{ action: 'restore', goodsId, expectedVersion: 3 }]);
  assert.equal(manage(goodsId).data.product.status, 0);
  assert.equal(detail(goodsId).code, 'GOODS_UNAVAILABLE');
});

test('改价后重新确认金额，下架不改变历史订单和重复结算结果', () => {
  const { admin, call, product, line, intent, order } = fixture();
  const { goodsId } = line;
  const history = order('list').data.orders[0];
  assert.equal(admin('update', { goodsId, product, expectedVersion: 1 }).success, true);
  assert.equal(order('create', intent).code, 'PRICE_CHANGED');
  const [current] = call('getCartList').data;
  assert.equal(current.name, '青柠乳酪');
  assert.equal(current.priceCents, product.priceCents);
  const receipt = order('create', intent).data.order;
  assert.equal(receipt.subtotalCents, product.priceCents);
  assert.equal(admin('setStatus', { goodsId, expectedVersion: 2, status: 0 }).success, true);
  assert.deepEqual(order('create', intent).data, { order: receipt, idempotentReplay: true });
  assert.deepEqual(order('detail', { orderId: history._id }).data.order, history);
});

test('会员试算和提交都会复核价格、规格、上下架状态，失效商品可移除', () => {
  const { admin, goods, call, product, line, intent, order } = fixture(OFFERS);
  const { goodsId } = line;
  intent.club.expectedTotalCents = order('club.quote', intent).data.totalPriceCents;
  const row = goods.find(item => item.goodsId === goodsId);
  row.priceCents += 100;
  assert.equal(order('create', intent).code, 'CLUB_PRICE_CHANGED');
  assert.notEqual(order('club.quote', intent).data.totalPriceCents, intent.club.expectedTotalCents);
  product.specConfig.filling = ['替换夹心'];
  assert.equal(admin('update', { goodsId, expectedVersion: 1, product }).success, true);
  assert.equal(order('club.quote', intent).code, 'INVALID_SPEC');
  assert.equal(subtotalCents(call('getCartList').data), null);
  const items = [{ _id: line._id, quantity: 1, spec: defaultSpec(product.specConfig) }];
  assert.equal(call('syncCart', { items }).success, true);
  assert.equal(order('club.quote', intent).success, true);
  assert.equal(admin('setStatus', { goodsId, expectedVersion: 2, status: 0 }).success, true);
  assert.equal(call('getRecommendGoods').data.some(item => item.goodsId === goodsId), false);
  assert.equal(order('create', intent).code, 'GOODS_OFF_SHELF');
  assert.equal(order('club.quote', intent).code, 'GOODS_OFF_SHELF');
  assert.equal(subtotalCents(call('getCartList').data), null);
  assert.equal(call('syncCart', { deleteId: line._id }).success, true);
  assert.deepEqual(call('getCartList').data, []);
});
