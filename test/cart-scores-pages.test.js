'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');

function loadPage(relativePath, wxMock) {
  const modulePath = path.join(ROOT, relativePath);
  let definition;
  const previousPage = global.Page;
  const previousWx = global.wx;
  global.Page = value => { definition = value; };
  global.wx = wxMock;
  delete require.cache[require.resolve(modulePath)];
  require(modulePath);
  global.Page = previousPage;
  global.wx = previousWx;
  assert.ok(definition, `${relativePath} should register a Page`);
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) { Object.assign(this.data, patch); }
  };
}

test('cart refreshes onShow and keeps a valid cart visible when recommendations fail', async () => {
  const calls = [];
  const wxMock = {
    cloud: {
      callFunction({ name }) {
        calls.push(name);
        if (name === 'getCartList') {
          return Promise.resolve({
            result: {
              success: true,
              data: [{
                _id: 'cart-1',
                goodsId: 'goods-1',
                name: '草莓蛋糕',
                imageUrl: '/images/cake.png',
                spec: '6寸 · 草莓 · 不需要 · 数字蜡烛 · 不需要 · 礼盒 · 无需增量',
                priceCents: 8800,
                price: '88.00',
                quantity: 1,
                checked: false
              }]
            }
          });
        }
        return Promise.reject(new Error('recommend service unavailable'));
      }
    }
  };
  const page = loadPage('miniprogram/pages/cart/cart.js', wxMock);
  global.wx = wxMock;
  await page.onShow();
  delete global.wx;

  assert.equal(page.onLoad, undefined, 'first entry must not issue an onLoad/onShow duplicate refresh');
  assert.deepEqual(calls, ['getCartList', 'getRecommendGoods']);
  assert.equal(page.data.cartItems.length, 1);
  assert.equal(page.data.cartItems[0].coreSpec, '6寸 · 草莓');
  assert.equal(page.data.cartItems[0].displayUrl, '/images/cake.png');
  assert.equal(page.data.cartError, '');
  assert.equal(page.data.loading, false);
  assert.match(page.data.recommendError, /推荐商品加载失败/);
});

test('cart rejects a malformed getCartList envelope instead of presenting it as an empty success', async () => {
  const wxMock = {
    cloud: {
      callFunction({ name }) {
        if (name === 'getCartList') return Promise.resolve({ result: { success: true, data: null } });
        return Promise.resolve({ result: { success: true, data: [] } });
      }
    }
  };
  const page = loadPage('miniprogram/pages/cart/cart.js', wxMock);
  global.wx = wxMock;
  await page.loadCartData();
  delete global.wx;

  assert.deepEqual(page.data.cartItems, []);
  assert.match(page.data.cartError, /购物车加载失败/);
  assert.equal(page.data.loading, false);
});

test('cart resolves cloud images and discards an older refresh that finishes last', async () => {
  const cartResponses = [];
  const tempResponses = [];
  const wxMock = {
    cloud: {
      callFunction({ name }) {
        if (name === 'getCartList') {
          return new Promise(resolve => cartResponses.push(resolve));
        }
        return Promise.resolve({ result: { success: true, data: [] } });
      },
      getTempFileURL(options) {
        tempResponses.push(options);
      }
    }
  };
  const page = loadPage('miniprogram/pages/cart/cart.js', wxMock);
  global.wx = wxMock;

  const olderLoad = page.loadCartData();
  cartResponses[0]({
    result: {
      success: true,
      data: [{ _id: 'old', imageUrl: 'cloud://bucket/old.png', spec: '', quantity: 1 }]
    }
  });
  await Promise.resolve();

  const newerLoad = page.loadCartData();
  cartResponses[1]({
    result: {
      success: true,
      data: [{ _id: 'new', imageUrl: 'cloud://bucket/new.png', spec: '', quantity: 1 }]
    }
  });
  await Promise.resolve();

  tempResponses[1].success({
    fileList: [{ fileID: 'cloud://bucket/new.png', status: 0, tempFileURL: 'https://temp/new.png' }]
  });
  await newerLoad;
  assert.equal(page.data.cartItems[0]._id, 'new');
  assert.equal(page.data.cartItems[0].displayUrl, 'https://temp/new.png');

  tempResponses[0].success({
    fileList: [{ fileID: 'cloud://bucket/old.png', status: 0, tempFileURL: 'https://temp/old.png' }]
  });
  await olderLoad;
  assert.equal(page.data.cartItems[0]._id, 'new');
  assert.equal(page.data.cartItems[0].displayUrl, 'https://temp/new.png');
  delete global.wx;
});

test('scores store and redeemed benefits remain visible when only score balance loading fails', async () => {
  const wxMock = {
    cloud: {
      callFunction({ name, data }) {
        if (name === 'getUserInfo') return Promise.reject(new Error('getUserInfo unavailable'));
        if (data.action === 'listStore') {
          return Promise.resolve({
            result: {
              success: true,
              data: { items: [{ _id: 'store-1', title: '生日券', requiredScores: 100 }], nextCursor: null, hasMore: false }
            }
          });
        }
        if (data.action === 'listBenefits') {
          return Promise.resolve({
            result: {
              success: true,
              data: {
                items: [{ benefitCode: 'TS001', status: 'ACTIVE', itemSnapshot: { title: '已兑换生日券' } }],
                nextCursor: null,
                hasMore: false
              }
            }
          });
        }
        throw new Error('unexpected call');
      }
    }
  };
  const page = loadPage('miniprogram/pages/scores/scores.js', wxMock);
  global.wx = wxMock;
  await page.onShow();
  delete global.wx;

  assert.equal(page.data.error, '');
  assert.equal(page.data.store[0].title, '生日券');
  assert.match(page.data.scoresError, /积分余额/);
  assert.equal(page.data.userScores, null, 'a failed balance request must not be presented as zero points');
  assert.equal(page.data.scoresLoading, false);
  assert.equal(page.data.benefits[0].title, '已兑换生日券');
  assert.equal(page.data.benefits[0].statusText, '可使用');
});

test('scores reports a listBenefits contract failure without hiding the store', async () => {
  const wxMock = {
    cloud: {
      callFunction({ name, data }) {
        if (name === 'getUserInfo') return Promise.resolve({ result: { success: true, data: { scores: 80 } } });
        if (data.action === 'listStore') {
          return Promise.resolve({ result: { success: true, data: { items: [{ _id: 'store-1', title: '券', requiredScores: 50 }], hasMore: false } } });
        }
        return Promise.resolve({ result: { success: true, data: {} } });
      }
    }
  };
  const page = loadPage('miniprogram/pages/scores/scores.js', wxMock);
  global.wx = wxMock;
  await page.load();
  delete global.wx;

  assert.equal(page.data.store.length, 1);
  assert.equal(page.data.error, '');
  assert.match(page.data.benefitsError, /加载失败/);
});

test('scores page uses localized labels and renders normalized benefit fields', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/scores/scores.wxml'), 'utf8');
  assert.match(wxml, /积分商城/);
  assert.match(wxml, /wx:if="\{\{scoresLoading\}\}"/);
  assert.match(wxml, /wx:elif="\{\{scoresError\}\}"/);
  assert.match(wxml, /wx:else class="user-scores">当前积分/);
  assert.match(wxml, /item\.statusText/);
  assert.doesNotMatch(wxml, /Points Store|No benefits available|Loading more/);
});

test('scores blocks redemption while the authoritative balance is still loading', () => {
  const toasts = [];
  const wxMock = { showToast: options => toasts.push(options) };
  const page = loadPage('miniprogram/pages/scores/scores.js', wxMock);
  page.data.scoresLoading = true;

  global.wx = wxMock;
  page.redeem({ currentTarget: { dataset: { item: { _id: 'reward-1', requiredScores: 1 } } } });
  delete global.wx;

  assert.equal(toasts.length, 1);
  assert.match(toasts[0].title, /加载中/);
});
