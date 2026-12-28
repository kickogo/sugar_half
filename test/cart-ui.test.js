'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { setImmediate: settle } = require('node:timers/promises');
const { createMock } = require('../preview/mock');
const { goods } = require('../config/goods_data.json');
const { STORAGE_KEYS } = require('../miniprogram/constants/storage-keys');

const file = require.resolve('../miniprogram/pages/cart/cart');
const source = fs.readFileSync(file, 'utf8');
const event = id => ({ currentTarget: { dataset: { id } } });

async function mount() {
  const mock = createMock({ goods });
  const writes = [];
  const routes = [];
  const dialogs = [];
  const badges = [];
  const cache = new Map([[STORAGE_KEYS.ORDER_MODE, 'delivery']]);
  const wx = {
    getStorageSync: key => cache.get(key),
    setTabBarBadge({ index, text }) { badges.push([index, text]); },
    removeTabBarBadge({ index }) { badges.push([index, null]); },
    showModal(opts) { dialogs.push(opts); },
    showToast() {},
    switchTab(opts) { routes.push(opts); },
    navigateTo(opts) { routes.push(opts); },
    cloud: {
      async callFunction(request) {
        if (request.name === 'mp_syncCart') writes.push(request.data);
        return mock(request);
      }
    }
  };
  let page;
  vm.runInNewContext(source, {
    wx, require: createRequire(file),
    Page(definition) {
      page = { ...definition, setData(patch) { Object.assign(this.data, patch); } };
    }
  }, { filename: file });
  await page.onShow();
  return { page, writes, routes, dialogs, cache, badges };
}

test('购物车返回时刷新取货偏好，继续点单使用点单标签页', async () => {
  const { page, cache, routes } = await mount();
  assert.equal(page.data.orderMode, 'delivery');
  page.onHide();
  cache.set(STORAGE_KEYS.ORDER_MODE, 'pickup');
  await page.onShow();
  assert.equal(page.data.orderMode, 'pickup');
  page.onBrowseGoods();
  assert.equal(routes[0].url, '/pages/goods/goods');
});

test('移除需确认，取消不写入，确认后移除整行并更新全选状态', async () => {
  const { page, writes, dialogs } = await mount();
  const id = page.data.cartItems[0]._id;
  page.toggleAllCheck();
  await page.increase(event(id));
  assert.equal(page.data.selectedCount, 2);
  page.onRemove(event(id));
  dialogs[0].success({ confirm: false });
  assert.equal(writes.length, 1);
  assert.equal(page.data.selectedCount, 2);
  page.onRemove(event(id));
  assert.match(dialogs[1].content, /2 件/);
  dialogs[1].success({ confirm: true });
  await settle();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].deleteId, id);
  assert.equal(page.data.cartItems.length, 0);
  assert.equal(page.data.allChecked, false);
  assert.equal(page.data.totalPrice, '0.00');
});

test('修改已选商品规格后保留勾选，按新价格结算，连点仅跳转一次', async () => {
  const { page, routes } = await mount();
  const row = page.data.cartItems[0];
  page.toggleCheck(event(row._id));
  page.onItemTap(event(row._id));
  const size = page.data.specOptions.size[1];
  page.onSpecOptionTap({ currentTarget: { dataset: { spec: 'size', name: size.name } } });
  const expected = ((row.currentBasePriceCents + size.priceDeltaCents) / 100).toFixed(2);
  assert.equal(page.data.editTotalPrice, expected);
  await page.onConfirmSpecEdit();
  assert.equal(page.data.cartItems[0].unitPrice, expected);
  assert.equal(page.data.totalPrice, expected);
  assert.equal(page.data.allChecked, true);
  page.goToCheckout();
  page.goToCheckout();
  assert.equal(routes.length, 1);
  assert.equal(routes[0].url, '/pages/checkout/checkout?ids=' + row._id);
  routes[0].fail();
  routes[0].complete();
  page.goToCheckout();
  assert.equal(routes.length, 2);
});

test('底栏角标按商品总件数更新，结算勾选不影响件数，清空购物车移除角标', async () => {
  const { page, badges, dialogs } = await mount();
  const id = page.data.cartItems[0]._id;
  page.toggleAllCheck();
  page.toggleAllCheck();
  assert.deepEqual(badges, [[3, '1']]);
  await page.increase(event(id));
  assert.deepEqual(badges.at(-1), [3, '2']);
  page.onRemove(event(id));
  dialogs[0].success({ confirm: true });
  await settle();
  assert.deepEqual(badges.at(-1), [3, null]);
});

test('从结算返回只恢复一次尚存在的勾选，再切换底栏以重新查询的购物车为准', async () => {
  const { page, routes } = await mount();
  page.toggleAllCheck();
  page.goToCheckout();
  page.onHide();
  routes[0].success();
  routes[0].complete();
  await page.onShow();
  assert.equal(page.data.selectedCount, 1);
  page.onHide();
  await page.onShow();
  assert.equal(page.data.selectedCount, 0);
});

test('跨页购物车查询等待在途写入，失败后读回实际数量，隐藏后不更新角标', async () => {
  const { trackCartWrite, showCartCount } = require('../miniprogram/utils/cart-activity');
  const { page, badges } = await mount();
  const pending = Promise.withResolvers();
  const failed = trackCartWrite(pending.promise);
  const first = page.onShow();
  await settle();
  assert.equal(page.data.loading, true);
  page.onHide();
  const second = page.onShow();
  pending.reject(new Error('timeout'));
  await assert.rejects(failed, /timeout/);
  await Promise.all([first, second]);
  assert.deepEqual(badges, [[3, '1'], [3, '1']]);
  const badge = [];
  const sum = showCartCount({ setTabBarBadge: value => badge.push(value) }, [{ quantity: 99 }, { quantity: 5 }]);
  assert.equal(sum, 104);
  assert.deepEqual(badge, [{ index: 3, text: '99+' }]);
});
