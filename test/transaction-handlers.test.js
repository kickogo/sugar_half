'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createFakeCloud, requireWithCloud } = require('./support/fakeCloud');

const root = path.resolve(__dirname, '..');
const validSpec = {
  size: '6寸',
  filling: '草莓',
  card: '不需要',
  candle: '无需蜡烛',
  mention: '不需要',
  packaging: '礼盒',
  cream: '无需增量'
};
const specConfig = {
  size: [{ name: '6寸', price: 0 }],
  filling: ['草莓'],
  card: ['不需要'],
  candle: ['无需蜡烛'],
  mention: ['不需要'],
  packaging: [{ name: '礼盒', price: 0 }],
  cream: [{ name: '无需增量', price: 0 }]
};

function baseData() {
  return {
    goods: [{
      _id: 'goods-1',
      name: '可信蛋糕',
      price: 298,
      imageUrl: '/trusted.png',
      status: 1,
      buyCount: 0,
      specConfig
    }],
    cart: [],
    orders: []
  };
}

test('syncCart cannot delete or update another user cart item', async () => {
  const data = baseData();
  data.cart.push({ _id: 'cart-other', _openid: 'user-b', goodsId: 'goods-1', spec: validSpec, quantity: 1 });
  const cloud = createFakeCloud(data, { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/syncCart/index.js'), cloud);

  const removeResult = await handler.main({ deleteId: 'cart-other', openid: 'user-b' });
  assert.equal(removeResult.success, false);
  assert.equal(removeResult.code, 'FORBIDDEN');

  const updateResult = await handler.main({ items: [{ _id: 'cart-other', spec: validSpec, quantity: 2 }] });
  assert.equal(updateResult.success, false);
  assert.equal(updateResult.code, 'FORBIDDEN');
  assert.equal(cloud._database.dump('cart')[0].quantity, 1);
});

test('syncCart creates server-owned snapshots and ignores forged price fields', async () => {
  const cloud = createFakeCloud(baseData(), { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/syncCart/index.js'), cloud);
  const result = await handler.main({
    items: [{
      goodsId: 'goods-1',
      spec: validSpec,
      quantity: 1,
      name: '伪造名称',
      price: 0.01,
      imageUrl: '/forged.png'
    }]
  });

  assert.equal(result.success, true);
  const stored = cloud._database.dump('cart')[0];
  assert.equal(result.data.cartItemId, stored._id);
  assert.equal(stored._openid, 'user-a');
  assert.equal(stored.name, '可信蛋糕');
  assert.equal(stored.priceCents, 29800);
  assert.equal(stored.imageUrl, '/trusted.png');

  const repeated = await handler.main({
    items: [{ goodsId: 'goods-1', spec: validSpec, quantity: 1 }]
  });
  assert.equal(repeated.data.cartItemId, stored._id);
  assert.equal(cloud._database.dump('cart')[0].quantity, 2);

  const updated = await handler.main({
    items: [{ _id: stored._id, spec: validSpec, quantity: 3 }]
  });
  assert.equal(updated.data.cartItemId, stored._id);
  assert.equal(cloud._database.dump('cart')[0].quantity, 3);
});

test('syncCart rejects multi-item writes before creating a partial cart', async () => {
  const cloud = createFakeCloud(baseData(), { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/syncCart/index.js'), cloud);
  const result = await handler.main({
    items: [
      { goodsId: 'goods-1', spec: validSpec, quantity: 1 },
      { goodsId: 'missing-goods', spec: validSpec, quantity: 1 }
    ]
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'INVALID_ARGUMENT');
  assert.equal(cloud._database.dump('cart').length, 0);
});

test('syncCart rejects mixed operations before deleting any cart item', async () => {
  const data = baseData();
  data.cart.push({
    _id: 'cart-a',
    _openid: 'user-a',
    goodsId: 'goods-1',
    spec: validSpec,
    quantity: 1
  });
  const cloud = createFakeCloud(data, { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/syncCart/index.js'), cloud);
  const result = await handler.main({
    deleteId: 'cart-a',
    items: [{ goodsId: 'missing-goods', spec: validSpec, quantity: 1 }]
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'INVALID_ARGUMENT');
  assert.equal(cloud._database.dump('cart').length, 1);
});

test('syncCart rejects off-shelf goods and invalid structured specs', async () => {
  const data = baseData();
  data.goods[0].status = 0;
  const cloud = createFakeCloud(data, { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/syncCart/index.js'), cloud);

  const offShelf = await handler.main({
    items: [{ goodsId: 'goods-1', spec: validSpec, quantity: 1 }]
  });
  assert.equal(offShelf.success, false);
  assert.equal(offShelf.code, 'GOODS_OFF_SHELF');

  data.goods[0].status = 1;
  const freshCloud = createFakeCloud(data, { openid: 'user-a' });
  const freshHandler = requireWithCloud(path.join(root, 'cloudfunctions/syncCart/index.js'), freshCloud);
  const invalidSpec = await freshHandler.main({
    items: [{ goodsId: 'goods-1', spec: { ...validSpec, filling: '伪造夹心' }, quantity: 1 }]
  });
  assert.equal(invalidSpec.success, false);
  assert.equal(invalidSpec.code, 'INVALID_SPEC');
  assert.equal(freshCloud._database.dump('cart').length, 0);
});

test('manageScores ignores event openid and blocks public add/deduct actions', async () => {
  const cloud = createFakeCloud(baseData(), { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/manageScores/index.js'), cloud);
  for (const action of ['add', 'deduct']) {
    const result = await handler.main({ action, openid: 'user-b', scores: 999999 });
    assert.equal(result.success, false);
    assert.equal(result.code, 'FORBIDDEN_ACTION');
  }
});

test('manageScores redeems atomically for the authenticated user', async () => {
  const data = baseData();
  data.users = [{ _id: 'user-row-a', _openid: 'user-a', scores: 100 }];
  data.scores_store = [{
    _id: 'reward-1',
    title: '甜品券',
    requiredScores: 40,
    stock: 2,
    redeemCount: 0,
    status: 1
  }];
  data.scores_log = [];
  const cloud = createFakeCloud(data, { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/manageScores/index.js'), cloud);
  const result = await handler.main({ action: 'redeem', scoreItemId: 'reward-1', openid: 'user-b' });

  assert.equal(result.success, true);
  assert.equal(result.data.remainingScores, 60);
  assert.equal(cloud._database.dump('users')[0].scores, 60);
  assert.equal(cloud._database.dump('scores_store')[0].stock, 1);
  assert.equal(cloud._database.dump('scores_log')[0]._openid, 'user-a');
});

test('benefitService lists only the current user benefits with deterministic pagination', async () => {
  const data = baseData();
  data.benefits = [
    { _id: 'benefit-c', _openid: 'user-a', benefitCode: 'C', status: 'ACTIVE', createdAt: 20, expiresAt: Date.now() + 100000 },
    { _id: 'benefit-b', _openid: 'user-a', benefitCode: 'B', status: 'ACTIVE', createdAt: 20, expiresAt: Date.now() + 100000 },
    { _id: 'benefit-a', _openid: 'user-a', benefitCode: 'A', status: 'ACTIVE', createdAt: 10, expiresAt: Date.now() + 100000 },
    { _id: 'benefit-z', _openid: 'user-b', benefitCode: 'Z', status: 'ACTIVE', createdAt: 30, expiresAt: Date.now() + 100000 }
  ];
  const cloud = createFakeCloud(data, { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/benefitService/index.js'), cloud);

  const first = await handler.main({ action: 'listBenefits', pageSize: 1 });
  assert.equal(first.success, true);
  assert.deepEqual(first.data.items.map(item => item.benefitCode), ['C']);
  assert.equal(first.data.hasMore, true);

  const second = await handler.main({ action: 'listBenefits', pageSize: 2, cursor: first.data.nextCursor });
  assert.equal(second.success, true);
  assert.deepEqual(second.data.items.map(item => item.benefitCode), ['B', 'A']);
  assert.equal(second.data.hasMore, false);
  assert.equal(second.data.nextCursor, null);
});

test('benefitService protected mutations require exactly one trusted admin role', async () => {
  const roleCases = [
    { label: 'missing', roles: [] },
    { label: 'customer', roles: [{ _id: 'role-customer', _openid: 'operator', role: 'customer' }] },
    { label: 'legacy staff', roles: [{ _id: 'role-staff', _openid: 'operator', role: 'staff' }] },
    {
      label: 'duplicate admin',
      roles: [
        { _id: 'role-admin-1', _openid: 'operator', role: 'admin' },
        { _id: 'role-admin-2', _openid: 'operator', role: 'admin' }
      ]
    }
  ];

  for (const roleCase of roleCases) {
    const data = baseData();
    data.roles = roleCase.roles;
    data.users = [{ _id: 'target-user', _openid: 'target', scores: 10 }];
    data.benefits = [{
      _id: 'benefit-1', benefitCode: 'BENEFIT-1', _openid: 'customer',
      status: 'ACTIVE', expiresAt: Date.now() + 100000
    }];
    const cloud = createFakeCloud(data, { openid: 'operator' });
    const handler = requireWithCloud(path.join(root, 'cloudfunctions/benefitService/index.js'), cloud);

    const redeemResult = await handler.main({
      action: 'redeemBenefit', benefitCode: 'BENEFIT-1', role: 'admin', isAdmin: true
    });
    assert.equal(redeemResult.code, 'FORBIDDEN', `${roleCase.label} must not redeem benefits`);

    const adjustResult = await handler.main({
      action: 'adjust', targetOpenid: 'target', delta: 5, reason: 'test adjustment', role: 'admin', isAdmin: true
    });
    assert.equal(adjustResult.code, 'FORBIDDEN', `${roleCase.label} must not adjust scores`);
    assert.equal(cloud._database.dump('benefits')[0].status, 'ACTIVE');
    assert.equal(cloud._database.dump('users')[0].scores, 10);
  }

  const adminData = baseData();
  adminData.roles = [{ _id: 'role-admin', _openid: 'operator', role: 'admin' }];
  adminData.users = [{ _id: 'target-user', _openid: 'target', scores: 10 }];
  adminData.benefits = [{
    _id: 'benefit-1', benefitCode: 'BENEFIT-1', _openid: 'customer',
    status: 'ACTIVE', expiresAt: Date.now() + 100000
  }];
  adminData.scores_log = [];
  const adminCloud = createFakeCloud(adminData, { openid: 'operator' });
  const adminHandler = requireWithCloud(path.join(root, 'cloudfunctions/benefitService/index.js'), adminCloud);

  const redeemResult = await adminHandler.main({ action: 'redeemBenefit', benefitCode: 'BENEFIT-1' });
  assert.equal(redeemResult.success, true);
  assert.equal(adminCloud._database.dump('benefits')[0].status, 'USED');

  const adjustResult = await adminHandler.main({
    action: 'adjust', targetOpenid: 'target', delta: 5, reason: 'test adjustment'
  });
  assert.equal(adjustResult.success, true);
  assert.equal(adminCloud._database.dump('users')[0].scores, 15);
});

test('getCartList keeps legacy specs readable and exposes structured specs', async () => {
  const data = baseData();
  data.cart.push(
    {
      _id: 'legacy',
      _openid: 'user-a',
      goodsId: 'goods-1',
      name: '旧商品',
      spec: '6寸 · 草莓',
      price: 12.5,
      quantity: 1
    },
    {
      _id: 'structured',
      _openid: 'user-a',
      goodsId: 'goods-1',
      name: '新商品',
      spec: validSpec,
      priceCents: 29800,
      basePriceCents: 29800,
      quantity: 1
    },
    { _id: 'other', _openid: 'user-b', goodsId: 'goods-1', quantity: 1 }
  );
  const cloud = createFakeCloud(data, { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/getCartList/index.js'), cloud);
  const result = await handler.main({});

  assert.equal(result.success, true);
  assert.equal(result.data.length, 2);
  assert.equal(result.data[0].spec, '6寸 · 草莓');
  assert.equal(result.data[0].priceCents, 1250);
  assert.equal(result.data[0].currentBasePriceCents, 29800);
  assert.equal(result.data[0].specConfig.size[0].priceDeltaCents, 0);
  assert.deepEqual(result.data[1].specData, validSpec);
  assert.equal(result.data[1].spec, Object.values(validSpec).join(' · '));

  data.goods[0].status = 0;
  const offShelfCloud = createFakeCloud(data, { openid: 'user-a' });
  const offShelfHandler = requireWithCloud(path.join(root, 'cloudfunctions/getCartList/index.js'), offShelfCloud);
  const offShelfResult = await offShelfHandler.main({});
  assert.equal(offShelfResult.data[0].specConfig, null);
  assert.equal(offShelfResult.data[0].currentBasePriceCents, null);
});

test('getRecommendGoods returns compatible recommendations plus hot and new DTO sections', async () => {
  const data = baseData();
  data.goods = [
    { ...data.goods[0], _id: 'older-hot', isRecommend: true, buyCount: 2, createdAt: 10 },
    { ...data.goods[0], _id: 'popular', isRecommend: false, buyCount: 99, createdAt: 30 },
    { ...data.goods[0], _id: 'newest-hot', isRecommend: true, buyCount: 1, createdAt: 40 }
  ];
  const cloud = createFakeCloud(data);
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/getRecommendGoods/index.js'), cloud);
  const result = await handler.main({});

  assert.equal(result.success, true);
  assert.deepEqual(result.data.map(item => item.goodsId), ['older-hot', 'newest-hot', 'popular']);
  assert.deepEqual(result.sections.hotProducts, result.data);
  assert.deepEqual(result.sections.newProducts.map(item => item.goodsId), ['newest-hot', 'popular', 'older-hot']);
  assert.equal(result.data[0].priceCents, 29800);
  assert.equal(result.data[0].specConfig.size[0].priceDeltaCents, 0);
});

test('getGoodsList exposes real document ids and only listed goods', async () => {
  const data = baseData();
  data.goods.push({
    _id: 'goods-off-shelf',
    name: '下架商品',
    price: 1,
    status: 0,
    buyCount: 999,
    specConfig
  });
  const cloud = createFakeCloud(data, { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/getGoodsList/index.js'), cloud);
  const result = await handler.main({});

  assert.equal(result.success, true);
  assert.deepEqual(result.data.items.map(item => item.goodsId), ['goods-1']);
  assert.equal(result.data.items[0].goodsId, data.goods[0]._id);
  assert.equal(result.data.items[0].specConfig.size[0].priceDeltaCents, 0);
  assert.equal(result.data.items[0].specConfig.packaging[0].priceDeltaCents, 0);
  assert.equal(result.data.hasMore, false);
  assert.equal(result.data.nextCursor, null);
});

test('getGoodsList filters, searches and paginates duplicate sort values', async () => {
  const data = baseData();
  data.goods = [
    { ...data.goods[0], _id: 'goods-a', name: '草莓一号', searchText: '草莓一号 清甜', category: 'birthday', buyCount: 10 },
    { ...data.goods[0], _id: 'goods-b', name: '草莓二号', searchText: '草莓二号 清甜', category: 'birthday', buyCount: 10 },
    { ...data.goods[0], _id: 'goods-c', name: '巧克力', searchText: '巧克力 浓郁', category: 'birthday', buyCount: 8 },
    { ...data.goods[0], _id: 'goods-d', name: '草莓礼盒', searchText: '草莓礼盒', category: 'gift', buyCount: 99 }
  ];
  const cloud = createFakeCloud(data);
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/getGoodsList/index.js'), cloud);

  const first = await handler.main({ category: 'birthday', keyword: '草莓', pageSize: 1 });
  assert.equal(first.success, true);
  assert.deepEqual(first.data.items.map(item => item.goodsId), ['goods-a']);
  assert.equal(first.data.hasMore, true);

  const second = await handler.main({ category: 'birthday', keyword: '草莓', pageSize: 1, cursor: first.data.nextCursor });
  assert.deepEqual(second.data.items.map(item => item.goodsId), ['goods-b']);
  assert.equal(second.data.hasMore, false);
  assert.equal(second.data.nextCursor, null);

  const empty = await handler.main({ category: 'missing' });
  assert.deepEqual(empty.data, { items: [], nextCursor: null, hasMore: false });

  const failingDatabase = {
    command: cloud._database.command,
    RegExp: options => cloud._database.RegExp(options),
    collection() {
      return {
        where() { return this; },
        orderBy() { return this; },
        limit() { return this; },
        async get() { throw new Error('query unavailable'); }
      };
    }
  };
  const failed = await handler._test.createHandler(failingDatabase)({});
  assert.deepEqual(failed, { success: false, code: 'INTERNAL_ERROR', errMsg: '商品加载失败，请稍后重试' });
});

test('quickOrder fails closed and directs every legacy checkout to confirmation', async () => {
  const data = baseData();
  data.cart.push({
    _id: 'cart-a',
    _openid: 'user-a',
    goodsId: 'goods-1',
    spec: validSpec,
    quantity: 2,
    price: 0.01,
    priceCents: 1
  });
  data.cart.push({
    _id: 'cart-b',
    _openid: 'user-b',
    goodsId: 'goods-1',
    spec: validSpec,
    quantity: 1
  });
  const cloud = createFakeCloud(data, { openid: 'user-a' });
  const handler = requireWithCloud(path.join(root, 'cloudfunctions/quickOrder/index.js'), cloud);
  for (const fulfillmentType of [undefined, 'STORE_PICKUP', 'DELIVERY']) {
    const result = await handler.main({
      cartItemIds: ['cart-a'],
      requestId: 'checkout_request_001',
      fulfillmentType
    });
    assert.equal(result.success, false);
    assert.equal(result.code, 'CHECKOUT_CONFIRMATION_REQUIRED');
  }
  assert.equal(cloud._database.dump('orders').length, 0);
  assert.deepEqual(cloud._database.dump('cart').map(item => item._id), ['cart-a', 'cart-b']);
  assert.equal(cloud._database.dump('goods')[0].buyCount, 0);
});
