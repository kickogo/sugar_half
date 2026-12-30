'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const file = path.resolve(__dirname, '../miniprogram/pages/cart/cart.js');
const source = fs.readFileSync(file, 'utf8');

function mount(write = async () => ({ result: { success: true } })) {
  const calls = [];
  const routes = [];
  const item = {
    _id: 'cart-a', goodsId: 'goods-a', name: '样例蛋糕', quantity: 1,
    priceCents: 6500, spec: '6寸 · 芒果', checked: true
  };
  const wx = {
    cloud: {
      callFunction(options) {
        calls.push({ name: options.name, data: options.data });
        if (options.name === 'mp_syncCart') return write();
        if (!['mp_getCartList', 'mp_getRecommendGoods'].includes(options.name)) {
          throw new Error('未模拟的接口 ' + options.name);
        }
        const data = options.name === 'mp_getCartList' ? [{ ...item, checked: false }] : [];
        return Promise.resolve({ result: { success: true, data } });
      }
    },
    navigateTo({ url }) { routes.push(url); },
    showModal({ success }) { success({ confirm: true }); },
    showToast() {}
  };
  let definition;
  vm.runInNewContext(source, {
    wx, Page(value) { definition = value; }, console, require: createRequire(file)
  }, { filename: file });
  const page = {
    ...definition,
    data: {
      ...definition.data, cartItems: [item], selectedCount: 1,
      allChecked: true, totalPrice: '65.00'
    },
    setData(patch) { Object.assign(this.data, patch); }
  };
  return { page, calls, routes };
}

test('单独重试推荐不清除购物车勾选和金额', async () => {
  const { page, calls } = mount();
  page.data.recommendError = '加载失败';
  await page.retryRecommend();
  assert.deepEqual({
    calls: calls.map(call => call.name), selected: page.data.selectedCount, total: page.data.totalPrice
  }, { calls: ['mp_getRecommendGoods'], selected: 1, total: '65.00' });
});

test('推荐商品连续点两次确认，在首次请求完成前只允许一次加购', async () => {
  const saved = Promise.withResolvers();
  const { page, calls } = mount(() => saved.promise);
  const spec = { size: '6寸', filling: '芒果', card: '无', candle: '无', mention: '无', packaging: '礼盒', cream: '原味' };
  const specConfig = Object.fromEntries(Object.entries(spec).map(([key, value]) => [
    key, ['size', 'packaging', 'cream'].includes(key) ? [{ name: value, priceDeltaCents: 0 }] : [value]
  ]));
  page.setData({
    currentEditItem: { goodsId: 'goods-b', priceCents: 6500, specConfig },
    specOptions: specConfig, selectedSpec: spec, isRecommendAdd: true, showSpecPopup: true
  });
  const pending = page.onConfirmSpecEdit();
  page.onConfirmSpecEdit();
  assert.equal(calls.filter(call => call.name === 'mp_syncCart').length, 1);
  saved.resolve({ result: { success: true } });
  await pending;
});

test('购物车从 98 连点两次加号不超过 99，写入未完成时不跳转结算', async () => {
  const saved = Promise.withResolvers();
  const { page, calls, routes } = mount(() => saved.promise);
  page.data.cartItems[0].quantity = 98;
  page.calculateTotal();
  const event = { currentTarget: { dataset: { id: 'cart-a' } } };
  const pending = page.increase(event);
  page.increase(event);
  page.goToCheckout();
  assert.deepEqual({
    writes: calls.filter(c => c.name === 'mp_syncCart').map(c => c.data.items[0].quantity),
    displayed: page.data.cartItems[0].quantity,
    navigations: routes.length
  }, { writes: [99], displayed: 99, navigations: 0 });
  saved.resolve({ result: { success: true } });
  await pending;
});


const cart = require('../miniprogram/services/cart');
const event = { currentTarget: { dataset: { id: 'cart-a' } } };

test('删除超时恢复勾选和金额，在读回实际结果前禁止提交', async () => {
  const { page, calls, routes } = mount(() => Promise.reject(new Error('timeout')));
  page.decrease(event);
  assert.equal(calls.length, 0);
  page.onRemove(event);
  assert.equal(page.data.cartItems.length, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.saving, false);
  assert.equal(page.data.cartItems[0].checked, true);
  assert.equal(page.data.totalPrice, '65.00');
  assert.match(page.data.cartError, /重新加载/);
  page.goToCheckout();
  page.decrease(event);
  assert.equal(routes.length, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].data.deleteId, 'cart-a');
  await page.retryCart();
  assert.equal(page.data.cartError, '');
  assert.equal(page.data.totalPrice, '0.00');
  assert.equal(calls.length, 2);
});

test('写入成功后恢复结算，达到上限后不再提交加号', async () => {
  const { page, calls, routes } = mount(() => Promise.resolve({ result: { success: true } }));
  page.data.cartItems[0].quantity = 98;
  await page.increase(event);
  await page.increase(event);
  page.goToCheckout();
  assert.equal(calls.length, 1);
  assert.equal(page.data.totalPrice, '6435.00');
  assert.deepEqual(routes, ['/pages/checkout/checkout?ids=cart-a']);
});

test('页面卸载后，未完成的保存不会更新页面', async () => {
  let resolve;
  const { page } = mount(() => new Promise(done => { resolve = done; }));
  const pending = page.increase(event);
  page.onUnload();
  page.setData = () => assert.fail('setData after unload');
  resolve({ result: { success: false } });
  await pending;
});

test('写入期间切回页面，等写入结束再刷新一次购物车', async () => {
  let resolve;
  const { page, calls } = mount(() => new Promise(done => { resolve = done; }));
  const pending = page.increase(event);
  page.onHide();
  await page.onShow();
  // 搭配推荐依赖服务端购物车，写入未结束时两个读请求都等待。
  assert.deepEqual(calls.map(c => c.name), ['mp_syncCart']);
  resolve({ result: { success: true } });
  await pending;
  assert.deepEqual(calls.map(c => c.name), ['mp_syncCart', 'mp_getCartList', 'mp_getRecommendGoods']);
  assert.equal(page.data.saving, false);
  assert.equal(page.data.selectedCount, 0);
});

test('规格价格按分计算，缺失现价不允许改规格，缺失商品价格不允许结算', () => {
  const { page, routes } = mount();
  const specConfig = {
    size: [{ name: '6寸', priceDeltaCents: 150 }], filling: ['草莓'], card: ['无'],
    candle: ['无'], mention: ['无'], packaging: [{ name: '礼盒', price: 0 }],
    cream: [{ name: '原味', price: 0 }, { name: '加量', price: 2 }]
  };
  const row = page.data.cartItems[0];
  Object.assign(row, { specConfig, currentBasePriceCents: null, spec: '6寸 · 草莓 · 无 · 无 · 无 · 礼盒 · 原味' });
  page.onItemTap(event);
  assert.equal(page.data.showSpecPopup, false);
  row.currentBasePriceCents = 6500;
  page.onItemTap(event);
  assert.equal(page.data.editTotalPrice, '66.50');
  page.onSpecOptionTap({ currentTarget: { dataset: { spec: 'cream', name: '加量' } } });
  assert.equal(page.data.editTotalPrice, '68.50');
  row.priceCents = null;
  row.price = null;
  page.calculateTotal();
  page.goToCheckout();
  assert.equal(page.data.totalPrice, '--');
  assert.equal(routes.length, 0);
  assert.equal(cart.subtotalCents([{ price: '0.10', quantity: 3 }]), 30);
});

test('旧版缺少加购 ID 时仅补查一次，缺失或匹配多条不能带错记录结算', async () => {
  const row = { _id: 'row-1', goodsId: 'cake', spec: '6寸 · 草莓 · 无 · 无 · 无 · 礼盒 · 原味' };
  const spec = cart.parseSpec(row.spec);
  let count = 0;
  let data = [row];
  const client = { cloud: { callFunction({ name }) {
    assert.equal(name, 'mp_getCartList');
    count++;
    return Promise.resolve({ result: { success: true, data } });
  } } };
  const resolve = (result = {}) => cart.resolveCartItemId(result, 'cake', spec, client);
  assert.equal(await resolve({ data: { cartItemId: 'direct' } }), 'direct');
  assert.equal(count, 0);
  assert.equal(await resolve(), 'row-1');
  data = [row, { ...row, _id: 'row-2' }];
  await assert.rejects(resolve(), /购物车继续结算/);
  data = [{ ...row, _id: ' ' }];
  await assert.rejects(resolve(), /购物车继续结算/);
  data = [];
  await assert.rejects(resolve(), /购物车继续结算/);
  assert.equal(count, 4);
});
