'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function loadPage(relativePath, wxMock) {
  let definition;
  global.Page = value => { definition = value; };
  global.wx = wxMock;
  const filename = path.join(root, relativePath);
  delete require.cache[require.resolve(filename)];
  require(filename);
  delete global.Page;
  const page = {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) { Object.assign(this.data, patch); }
  };
  return page;
}

function goodsResult(goodsId) {
  return {
    result: {
      success: true,
      data: {
        items: [{ goodsId, name: goodsId, desc: '', priceCents: 100, priceText: '1.00', imageUrl: '', specConfig: null }],
        nextCursor: null,
        hasMore: false
      }
    }
  };
}

const selectedSpec = {
  size: '6寸',
  filling: '草莓',
  card: '不需要',
  candle: '无需蜡烛',
  mention: '不需要',
  packaging: '礼盒',
  cream: '无需增量'
};

const specOptions = {
  size: [{ name: '6寸', priceDeltaCents: 0 }],
  filling: ['草莓'],
  card: ['不需要'],
  candle: ['无需蜡烛'],
  mention: ['不需要'],
  packaging: [{ name: '礼盒', priceDeltaCents: 0 }],
  cream: [{ name: '无需增量', priceDeltaCents: 0 }]
};

function prepareSelectedGoods(page) {
  Object.assign(page.data, {
    currentItem: { goodsId: 'goods-1', name: '测试蛋糕', priceCents: 1000 },
    selectedSpec: { ...selectedSpec },
    specOptions,
    showSpecPopup: true
  });
}

test('a category change supersedes an in-flight goods request', async () => {
  const first = deferred();
  const second = deferred();
  const calls = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction(options) {
        calls.push(options);
        return calls.length === 1 ? first.promise : second.promise;
      }
    }
  });

  page.onLoad();
  page.onCategoryTap({ currentTarget: { dataset: { id: 'birthday' } } });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].data.category, 'birthday');

  first.resolve(goodsResult('stale-goods'));
  await first.promise;
  await Promise.resolve();
  assert.deepEqual(page.data.filteredGoods, []);
  assert.equal(page.data.loading, true);

  second.resolve(goodsResult('current-goods'));
  await second.promise;
  await Promise.resolve();
  assert.deepEqual(page.data.filteredGoods.map(item => item.goodsId), ['current-goods']);
  assert.equal(page.data.loading, false);
  delete global.wx;
});

test('goods page refreshes the order mode when a cached tab is shown again', async () => {
  let storedMode = 'delivery';
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    getStorageSync() { return storedMode; },
    cloud: { callFunction() { return Promise.resolve(goodsResult('goods')); } }
  });

  page.onLoad();
  assert.equal(page.data.orderMode, 'delivery');

  storedMode = 'pickup';
  await page.onShow();
  assert.equal(page.data.orderMode, 'pickup');
  delete global.wx;
});

test('goods page refreshes its store header from the public store configuration', async () => {
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    getStorageSync() { return ''; },
    cloud: { callFunction({ name }) {
      if (name === 'mp_storeConfigService') return Promise.resolve({ result: { success: true, data: { config: {
        version: 2, name: '甜序测试店', businessHours: { open: '10:00', close: '20:30' }
      } } } });
      return Promise.resolve(goodsResult('goods'));
    } }
  });

  page.onLoad();
  await page.loadStoreHeader();

  assert.equal(page.data.storeName, '甜序测试店');
  assert.equal(page.data.storeBusinessHours, '10:00–20:30');
  delete global.wx;
});

test('additional specification options remain selectable', () => {
  const page = loadPage('miniprogram/pages/goods/goods.js', {});
  page.data.currentItem = { priceCents: 1000 };
  page.data.specOptions = { ...specOptions,
    packaging: [
      { name: '普通包装', priceDeltaCents: 0 },
      { name: '礼盒', priceDeltaCents: 200 }
    ]
  };
  page.data.selectedSpec = { ...selectedSpec, packaging: '普通包装' };

  page.onSpecOptionTap({ currentTarget: { dataset: { spec: 'packaging', name: '礼盒' } } });

  assert.equal(page.data.selectedSpec.packaging, '礼盒');
  assert.equal(page.data.totalPriceCents, 1200);
  assert.equal(page.data.totalPrice, '12.00');
  delete global.wx;
});

test('goods specification footer binds both order actions', () => {
  const wxml = fs.readFileSync(path.join(root, 'miniprogram/pages/goods/goods.wxml'), 'utf8');
  assert.match(wxml, /bindtap="onConfirmAddToCart"/);
  assert.match(wxml, /bindtap="onBuyNow"/);
  assert.doesNotMatch(wxml, /最快今日可取|会员价|骑行约|promotion-row|促销/);
});

test('goods card opens detail while the specification shortcut stops bubbling', () => {
  const navigations = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', { navigateTo: options => navigations.push(options) });
  page.onGoodsTap({ currentTarget: { dataset: { id: 'goods id/1' } } });
  assert.equal(navigations[0].url, '/pages/goods-detail/goods-detail?id=goods%20id%2F1');
  const wxml = fs.readFileSync(path.join(root, 'miniprogram/pages/goods/goods.wxml'), 'utf8');
  assert.match(wxml, /bindtap="onGoodsTap"/);
  assert.match(wxml, /catchtap="onCartIconTap"/);
  delete global.wx;
});

test('homepage omits redundant order-entry badges', () => {
  const wxml = fs.readFileSync(path.join(root, 'miniprogram/pages/index/index.wxml'), 'utf8');
  assert.doesNotMatch(wxml, /entry-icon|>店<|>送<|>车</);
});

test('homepage refreshes its cart quantity hint from the existing cart query', async () => {
  const calls = [];
  const page = loadPage('miniprogram/pages/index/index.js', {
    cloud: {
      callFunction(options) {
        calls.push(options);
        return Promise.resolve({
          result: { success: true, data: [{ quantity: 2 }, { quantity: 3 }] }
        });
      }
    }
  });

  await page.onShow();
  page.onUnload();
  assert.deepEqual(calls, [
    { name: 'mp_getCartList', data: {} },
    { name: 'mp_storeConfigService', data: { action: 'getPublic' } }
  ]);
  assert.equal(page.data.cartCount, 5);
  delete global.wx;
});

test('adding a selected specification syncs the trusted cart payload', async () => {
  const calls = [];
  const toasts = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction(options) {
        calls.push(options);
        return Promise.resolve({ result: { success: true, data: { cartItemId: 'cart-1' } } });
      }
    },
    showToast(options) { toasts.push(options); }
  });
  prepareSelectedGoods(page);

  const submitted = await page.onConfirmAddToCart();

  assert.equal(submitted, true);
  assert.deepEqual(calls, [{
    name: 'mp_syncCart',
    data: { items: [{ goodsId: 'goods-1', spec: selectedSpec, quantity: 1 }] }
  }, { name: 'mp_getCartList', data: {} }]);
  assert.equal(toasts[0].title, '已加入购物车');
  assert.equal(page.data.showSpecPopup, false);
  assert.equal(page.data.submittingAction, '');
  delete global.wx;
});

test('buying a selected specification navigates with the synced cart item id', async () => {
  const navigations = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction() {
        return Promise.resolve({ result: { success: true, data: { cartItemId: 'cart id/1' } } });
      }
    },
    navigateTo(options) { navigations.push(options); },
    showToast() {}
  });
  prepareSelectedGoods(page);

  const submitted = await page.onBuyNow();

  assert.equal(submitted, true);
  assert.equal(navigations.length, 1);
  assert.equal(navigations[0].url, '/pages/checkout/checkout?ids=cart%20id%2F1');
  assert.equal(page.data.showSpecPopup, false);
  assert.equal(page.data.submittingAction, '');
  delete global.wx;
});

test('buy now resolves the cart id from a legacy successful sync response without writing twice', async () => {
  const calls = [];
  const navigations = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction(options) {
        calls.push(options);
        if (options.name === 'mp_syncCart') {
          return Promise.resolve({ result: { success: true } });
        }
        return Promise.resolve({
          result: {
            success: true,
            data: [{
              _id: 'legacy-cart-1',
              goodsId: 'goods-1',
              specData: { ...selectedSpec },
              quantity: 1
            }]
          }
        });
      }
    },
    navigateTo(options) { navigations.push(options); },
    showToast() {}
  });
  prepareSelectedGoods(page);

  const submitted = await page.onBuyNow();

  assert.equal(submitted, true);
  assert.deepEqual(calls.map(call => call.name), ['mp_syncCart', 'mp_getCartList']);
  assert.equal(calls.filter(call => call.name === 'mp_syncCart').length, 1);
  assert.equal(navigations[0].url, '/pages/checkout/checkout?ids=legacy-cart-1');
  assert.equal(page.data.showSpecPopup, false);
  assert.equal(page.data.submittingAction, '');
  delete global.wx;
});

test('a cloud function deployment failure is surfaced without a legacy read fallback', async () => {
  const calls = [];
  const toasts = [];
  const navigations = [];
  const deploymentError = new Error("cloud.callFunction:fail -504002 Cannot find module 'wx-server-sdk'");
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction(options) {
        calls.push(options);
        return Promise.reject(deploymentError);
      }
    },
    navigateTo(options) { navigations.push(options); },
    showToast(options) { toasts.push(options); }
  });
  prepareSelectedGoods(page);

  const submitted = await page.onBuyNow();

  assert.equal(submitted, false);
  assert.deepEqual(calls.map(call => call.name), ['mp_syncCart']);
  assert.equal(navigations.length, 0);
  assert.equal(toasts[0].title, deploymentError.message);
  assert.equal(page.data.submittingAction, '');
  delete global.wx;
});

test('an incomplete specification is rejected before syncing the cart', async () => {
  let cloudCalls = 0;
  const toasts = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction() {
        cloudCalls += 1;
        return Promise.resolve({ result: { success: true } });
      }
    },
    showToast(options) { toasts.push(options); }
  });
  prepareSelectedGoods(page);
  page.data.selectedSpec.cream = '';

  const submitted = await page.onBuyNow();

  assert.equal(submitted, false);
  assert.equal(cloudCalls, 0);
  assert.equal(toasts[0].title, '请先完成规格选择');
  assert.equal(page.data.showSpecPopup, true);
  assert.equal(page.data.submittingAction, '');
  delete global.wx;
});

test('a complete but unavailable specification is rejected before syncing the cart', async () => {
  let cloudCalls = 0;
  const toasts = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction() {
        cloudCalls += 1;
        return Promise.resolve({ result: { success: true } });
      }
    },
    showToast(options) { toasts.push(options); }
  });
  prepareSelectedGoods(page);
  page.data.selectedSpec.filling = '不存在的夹心';

  const submitted = await page.onConfirmAddToCart();

  assert.equal(submitted, false);
  assert.equal(cloudCalls, 0);
  assert.equal(toasts[0].title, '请先完成规格选择');
  assert.equal(page.data.showSpecPopup, true);
  delete global.wx;
});

test('a pending specification submit blocks duplicate cart writes', async () => {
  const response = deferred();
  let cloudCalls = 0;
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction() {
        cloudCalls += 1;
        return response.promise;
      }
    },
    showToast() {}
  });
  prepareSelectedGoods(page);

  const firstSubmit = page.onConfirmAddToCart();
  const duplicateSubmit = await page.onBuyNow();

  assert.equal(duplicateSubmit, false);
  assert.equal(cloudCalls, 1);
  assert.equal(page.data.submittingAction, 'cart');

  response.resolve({ result: { success: true, data: { cartItemId: 'cart-1' } } });
  assert.equal(await firstSubmit, true);
  assert.equal(page.data.submittingAction, '');
  delete global.wx;
});

test('加购成功而旧版记录补查失败时关闭弹窗，防止再次加购', async t => {
  const calls = [];
  const notices = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: { callFunction({ name }) {
      calls.push(name);
      if (name === 'mp_syncCart') return Promise.resolve({ result: { success: true } });
      return Promise.reject(new Error('timeout'));
    } },
    showToast({ title }) { notices.push(title); }
  });
  t.after(() => { delete global.wx; });
  prepareSelectedGoods(page);
  assert.equal(await page.onBuyNow(), false);
  assert.equal(page.data.showSpecPopup, false);
  assert.equal(await page.onBuyNow(), false);
  assert.deepEqual(calls, ['mp_syncCart', 'mp_getCartList']);
  assert.match(notices[0], /已加入购物车/);
});

test('缺少价格时商品页拦截加购', async t => {
  const page = loadPage('miniprogram/pages/goods/goods.js', { showToast() {} });
  t.after(() => { delete global.wx; });
  prepareSelectedGoods(page);
  page.data.currentItem.priceCents = null;
  page.calcTotalPrice();
  assert.equal(page.data.totalPrice, '--');
  assert.equal(await page.onConfirmAddToCart(), false);
  assert.equal(page.data.showSpecPopup, true);
});

test('从首页到点单沿用取货方式，浏览蛋糕不会清空已有选择', t => {
  const cache = new Map();
  const { STORAGE_KEYS } = require('../miniprogram/constants/storage-keys');
  const wx = {
    switchTab({ url }) { assert.equal(url, '/pages/goods/goods'); },
    getStorageSync: key => cache.get(key),
    setStorageSync: (key, value) => cache.set(key, value)
  };
  t.after(() => { delete global.wx; });
  const home = loadPage('miniprogram/pages/index/index.js', wx);
  const menu = loadPage('miniprogram/pages/goods/goods.js', wx);
  const tap = mode => ({ currentTarget: { dataset: { mode } } });
  home.goToGoods(tap('delivery'));
  home.goToGoods(tap(undefined));
  menu.syncOrderMode();
  assert.equal(menu.data.orderMode, 'delivery');
  menu.onModeTap(tap('pickup'));
  assert.equal(cache.get(STORAGE_KEYS.ORDER_MODE), 'pickup');
  menu.onModeTap(tap('unknown'));
  assert.equal(menu.data.orderMode, 'pickup');
});

test('搜索等待期间旧结果不能覆盖新关键词，重置同时清空分类和关键词', async t => {
  const first = deferred();
  const calls = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: { callFunction(request) {
      calls.push(request.data);
      return calls.length === 1 ? first.promise : Promise.resolve(goodsResult('g2'));
    } }
  });
  t.after(() => { page.onUnload(); delete global.wx; });
  page.onLoad();
  page.onSearchInput({ detail: { value: '芒果' } });
  first.resolve(goodsResult('old'));
  await first.promise;
  await Promise.resolve();
  assert.equal(page.data.loading, true);
  assert.deepEqual(page.data.filteredGoods, []);
  await page.onSubmitSearch();
  assert.equal(calls[1].keyword, '芒果');
  page.setData({ activeCategory: 'birthday' });
  await page.onResetFilters();
  assert.equal(page.data.activeCategory, 'all');
  assert.equal(page.data.searchText, '');
  assert.equal(calls.length, 3);
});
