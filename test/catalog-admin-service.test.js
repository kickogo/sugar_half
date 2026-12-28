'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createFakeCloud, requireWithCloud } = require('./support/fakeCloud');

const servicePath = path.join(__dirname, '../cloudfunctions/catalogAdminService/index.js');

function product(overrides = {}) {
  return {
    name: 'Berry cake', priceCents: 12800,
    imageUrl: 'cloud://test-env.bucket-id/product-images/2026-09-06/main.jpg',
    detailImageUrls: ['cloud://test-env.bucket-id/product-images/2026-09-06/detail.png'],
    category: 'birthday', desc: 'Fresh cake', isRecommend: false, addonEnabled: false, addonPriceCents: null,
    specConfig: {
      size: [{ name: 'small', priceDeltaCents: 0 }], filling: ['berry'], card: ['none'], candle: ['none'],
      mention: ['none'], packaging: [{ name: 'standard', priceDeltaCents: 0 }], cream: [{ name: 'standard', priceDeltaCents: 0 }]
    },
    ...overrides
  };
}

function setup(initial = {}, cloudOptions = { openid: 'admin' }) {
  const cloud = createFakeCloud({ roles: [{ _id: 'role-1', _openid: 'admin', role: 'admin' }], goods: [], ...initial }, cloudOptions);
  const module = requireWithCloud(servicePath, cloud);
  return {
    cloud,
    main: module.main,
    handler: module._test.createHandler(cloud._database, { now: () => 1000, cursorSecret: 'test-secret' }),
    context: { openid: 'admin', envId: 'test-env' }
  };
}

test('catalog admin requires exactly one admin role record', async () => {
  for (const roles of [[], [{ _id: 'role-1', _openid: 'admin', role: 'staff' }], [
    { _id: 'role-1', _openid: 'admin', role: 'admin' }, { _id: 'role-2', _openid: 'admin', role: 'admin' }
  ]]) {
    const { handler, context } = setup({ roles });
    await assert.rejects(handler({ action: 'list' }, context), error => error.code === 'STAFF_FORBIDDEN');
  }
});

test('create ignores no system fields and always creates an off-shelf versioned product', async () => {
  const { handler, context, cloud } = setup();
  const result = await handler({ action: 'create', product: product() }, context);
  assert.deepEqual(result, { goodsId: 'generated_1', status: 0, version: 1 });
  const stored = cloud._database.dump('goods')[0];
  assert.equal(stored.status, 0);
  assert.equal(stored.buyCount, 0);
  assert.equal(stored.version, 1);
  assert.equal(stored.createdAt, 1000);
  assert.equal(stored.searchText, 'berry cake fresh cake');

  await assert.rejects(
    handler({ action: 'create', product: { ...product(), status: 1 } }, context),
    error => error.code === 'INVALID_PRODUCT'
  );
  for (const field of ['openid', '_openid', 'role', 'isAdmin']) {
    await assert.rejects(
      handler({ action: 'create', product: product(), [field]: 'forged' }, context),
      error => error.code === 'STAFF_FORBIDDEN'
    );
  }
});

test('ignores only WeChat runtime metadata without trusting or persisting it', async () => {
  const { handler, context, cloud, main } = setup();
  const runtimeMetadata = {
    userInfo: { openId: 'forged-runtime-openid', role: 'admin' },
    tcbContext: { OPENID: 'forged-tcb-openid', env: 'other-env' }
  };

  const listed = await handler({ action: 'list', ...runtimeMetadata }, context);
  assert.deepEqual(listed.items, []);
  const runtimeResult = await main({ action: 'list', ...runtimeMetadata });
  assert.equal(runtimeResult.success, true);

  await handler({ action: 'create', product: product(), ...runtimeMetadata }, context);
  const stored = cloud._database.dump('goods')[0];
  assert.equal(Object.prototype.hasOwnProperty.call(stored, 'userInfo'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(stored, 'tcbContext'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(stored, '_openid'), false);

  await assert.rejects(
    handler({ action: 'list', unexpectedMetadata: {} }, context),
    error => error.code === 'INVALID_ARGUMENT'
  );

  const customer = setup({ roles: [{ _id: 'role-customer', _openid: 'customer', role: 'customer' }] }, { openid: 'customer' });
  const forbidden = await customer.main({ action: 'list', ...runtimeMetadata });
  assert.equal(forbidden.success, false);
  assert.equal(forbidden.code, 'STAFF_FORBIDDEN');
});

test('update uses version CAS and preserves server-owned state', async () => {
  const existing = { _id: 'goods-1', ...product(), status: 1, buyCount: 7, version: 0, createdAt: 10, updatedAt: 20 };
  const { handler, context, cloud } = setup({ goods: [existing] });
  const updated = await handler({ action: 'update', goodsId: 'goods-1', expectedVersion: 0, product: product({ name: 'New name' }) }, context);
  assert.equal(updated.version, 1);
  const stored = cloud._database.dump('goods')[0];
  assert.equal(stored.name, 'New name');
  assert.equal(stored.status, 1);
  assert.equal(stored.buyCount, 7);
  assert.equal(stored.createdAt, 10);
  await assert.rejects(
    handler({ action: 'update', goodsId: 'goods-1', expectedVersion: 0, product: product() }, context),
    error => error.code === 'VERSION_CONFLICT'
  );
});

test('publish revalidates the stored product and image/spec rules are strict', async () => {
  const broken = { _id: 'goods-1', ...product(), specConfig: { size: [] }, status: 0, buyCount: 0, version: 1, createdAt: 1, updatedAt: 1 };
  const { handler, context } = setup({ goods: [broken] });
  await assert.rejects(
    handler({ action: 'setStatus', goodsId: 'goods-1', expectedVersion: 1, status: 1 }, context),
    error => error.code === 'PRODUCT_NOT_PUBLISHABLE'
  );
  await assert.rejects(
    handler({ action: 'create', product: product({ detailImageUrls: ['cloud://other.bucket-id/product-images/x.jpg'] }) }, context),
    error => error.code === 'INVALID_IMAGE'
  );
  await assert.rejects(
    handler({ action: 'create', product: product({ specConfig: { ...product().specConfig, unknown: ['x'] } }) }, context),
    error => error.code === 'INVALID_SPEC'
  );
  await assert.rejects(
    handler({ action: 'create', product: product() }, { openid: 'admin' }),
    error => error.code === 'INVALID_IMAGE'
  );
});

test('admin list cursor is stable and bound to its filters', async () => {
  const firstProduct = { _id: 'goods-1', ...product(), status: 0, buyCount: 0, version: 1, createdAt: 1, updatedAt: 30 };
  const secondProduct = { _id: 'goods-2', ...product({ name: 'Second' }), status: 0, buyCount: 0, version: 1, createdAt: 1, updatedAt: 20 };
  const { handler, context } = setup({ goods: [firstProduct, secondProduct] });
  const first = await handler({ action: 'list', status: 0, pageSize: 1 }, context);
  assert.deepEqual(first.items.map(item => item.goodsId), ['goods-1']);
  assert.equal(first.hasMore, true);
  const second = await handler({ action: 'list', status: 0, pageSize: 1, cursor: first.nextCursor }, context);
  assert.deepEqual(second.items.map(item => item.goodsId), ['goods-2']);
  await assert.rejects(
    handler({ action: 'list', status: 1, pageSize: 1, cursor: first.nextCursor }, context),
    error => error.code === 'INVALID_CURSOR'
  );
});

test('admin reads do not silently round an unsafe legacy yuan price', async () => {
  const legacy = { _id: 'goods-1', ...product(), priceCents: undefined, price: 1.234, status: 0, version: 0, updatedAt: 1 };
  const { handler, context } = setup({ goods: [legacy] });
  const result = await handler({ action: 'get', goodsId: 'goods-1' }, context);
  assert.equal(result.product.priceCents, null);
});
