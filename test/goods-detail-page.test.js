'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const pagePath = path.join(root, 'miniprogram/pages/goods-detail/goods-detail.js');

function product() {
  return {
    goodsId: 'goods-1', name: 'Cake', priceCents: 1000, priceText: '10.00', imageUrl: 'main', detailImageUrls: ['detail'], desc: '',
    specConfig: {
      size: [{ name: 'small', priceDeltaCents: 100, price: 1 }], filling: ['berry'], card: ['none'], candle: ['none'],
      mention: ['none'], packaging: [{ name: 'box', priceDeltaCents: 200, price: 2 }], cream: [{ name: 'standard', priceDeltaCents: 0, price: 0 }]
    }
  };
}

function loadPage(wxMock) {
  let definition;
  global.Page = value => { definition = value; };
  global.wx = wxMock;
  delete require.cache[require.resolve(pagePath)];
  require(pagePath);
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) { Object.assign(this.data, patch); }
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

test('detail loads manual gallery, resets quantity and computes all priced specs', async () => {
  const page = loadPage({ cloud: { callFunction: () => Promise.resolve({ result: { success: true, data: { product: product() } } }) } });
  page._active = true;
  page._sequence = 0;
  page._submitSequence = 0;
  page.data.goodsId = 'goods-1';
  page.data.quantity = 8;
  await page.loadProduct();
  assert.deepEqual(page.data.images, ['main', 'detail']);
  assert.equal(page.data.quantity, 1);
  assert.equal(page.data.totalPriceCents, 1300);
  assert.equal(page.data.canPurchase, true);
  const wxml = fs.readFileSync(path.join(root, 'miniprogram/pages/goods-detail/goods-detail.wxml'), 'utf8');
  assert.match(wxml, /autoplay="\{\{false\}\}"/);
  assert.doesNotMatch(wxml, /autoplay="true"/);
});

test('商品详情可切换到购物车，提交中禁止跳转', () => {
  const routes = [];
  const page = loadPage({ switchTab: ({ url }) => routes.push(url) });
  page.data.submittingAction = 'cart';
  page.onOpenCart();
  assert.deepEqual(routes, []);
  page.data.submittingAction = '';
  page.onOpenCart();
  assert.deepEqual(routes, ['/pages/cart/cart']);
});

test('detail buy now reuses syncCart and checkout cart item id', async () => {
  const calls = [];
  const navigations = [];
  const page = loadPage({
    cloud: { callFunction(options) { calls.push(options); return Promise.resolve({ result: { success: true, data: { cartItemId: 'cart/1' } } }); } },
    navigateTo: options => navigations.push(options),
    showToast() {}
  });
  page._active = true;
  page._submitSequence = 0;
  Object.assign(page.data, {
    goodsId: 'goods-1', product: product(), specOptions: product().specConfig,
    selectedSpec: { size: 'small', filling: 'berry', card: 'none', candle: 'none', mention: 'none', packaging: 'box', cream: 'standard' },
    quantity: 2, canPurchase: true
  });
  assert.equal(await page.onBuyNow(), true);
  assert.deepEqual(calls, [{ name: 'mp_syncCart', data: { items: [{ goodsId: 'goods-1', spec: page.data.selectedSpec, quantity: 2 }] } }]);
  assert.equal(navigations[0].url, '/pages/checkout/checkout?ids=cart%2F1');
  assert.equal(page.data.submittingAction, '');
});

test('detail freezes the submitted selection while resolving a legacy cart id', async () => {
  const sync = deferred();
  const calls = [];
  const navigations = [];
  const page = loadPage({
    cloud: { callFunction(options) {
      calls.push(options);
      if (options.name === 'mp_syncCart') return sync.promise;
      return Promise.resolve({ result: { success: true, data: [{ _id: 'legacy-1', goodsId: 'goods-1', specData: calls[0].data.items[0].spec }] } });
    } },
    navigateTo: options => navigations.push(options), showToast() {}
  });
  page._active = true;
  page._submitSequence = 0;
  Object.assign(page.data, {
    goodsId: 'goods-1', product: product(), specOptions: product().specConfig,
    selectedSpec: { size: 'small', filling: 'berry', card: 'none', candle: 'none', mention: 'none', packaging: 'box', cream: 'standard' },
    quantity: 1, canPurchase: true
  });

  const pending = page.onBuyNow();
  page.onSpecOptionTap({ currentTarget: { dataset: { spec: 'size', name: 'different' } } });
  page.changeQuantity({ currentTarget: { dataset: { delta: 1 } } });
  assert.equal(page.data.selectedSpec.size, 'small');
  assert.equal(page.data.quantity, 1);
  page.data.selectedSpec = { ...page.data.selectedSpec, size: 'different' };
  sync.resolve({ result: { success: true } });

  assert.equal(await pending, true);
  assert.deepEqual(calls.map(call => call.name), ['mp_syncCart', 'mp_getCartList']);
  assert.equal(navigations[0].url, '/pages/checkout/checkout?ids=legacy-1');
});

test.after(() => { delete global.Page; delete global.wx; delete require.cache[require.resolve(pagePath)]; });

test('详情首屏价格无效时不可购买', async () => {
  const invalid = { ...product(), priceCents: null };
  const page = loadPage({ cloud: { callFunction: async () => ({ result: { success: true, data: { product: invalid } } }) } });
  page._active = true;
  page._sequence = 0;
  page._submitSequence = 0;
  await page.loadProduct();
  assert.equal(page.data.canPurchase, false);
  assert.equal(page.data.totalPrice, '--');
});
