'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { setImmediate: settle } = require('node:timers/promises');
const { createMock } = require('../preview/mock');
const cake = require('../preview/demo-goods')[0];
const fixed = Object.fromEntries(Object.entries(cake.specConfig).map(([key, options]) => [key, options.slice(0, 1)]));
const goods = [
  {
    ...cake, goodsId: 'a', priceCents: 12345, imageUrl: 'cloud://shop/a.png',
    specConfig: { ...fixed, size: [{ name: '8寸', priceDeltaCents: 2500 }, { name: '6寸', priceDeltaCents: 1000 }] }
  },
  { ...cake, goodsId: 'b', priceCents: 9000, specConfig: fixed }
];
const file = require.resolve('../miniprogram/pages/cart/cart');
const source = fs.readFileSync(file, 'utf8');
const event = dataset => ({ currentTarget: { dataset } });
const ids = page => Array.from(page.data.recommendItems, item => item.goodsId);

function mount() {
  const mock = createMock({ goods });
  const calls = [];
  const handlers = {};
  const wx = {
    showToast() {},
    showModal({ success }) { success({ confirm: true }); },
    cloud: {
      getTempFileURL({ fileList, success }) {
        success({ fileList: fileList.map(fileID => ({ fileID, status: 0, tempFileURL: 'https://temp/a.png' })) });
      },
      async callFunction(request) {
        calls.push(request.name);
        if (handlers[request.name]) await handlers[request.name]();
        return mock(request);
      }
    }
  };
  let page;
  vm.runInNewContext(source, { wx, require: createRequire(file), Page(value) { page = value; } }, { filename: file });
  page.setData = patch => Object.assign(page.data, patch);
  return { page, calls, handlers };
}

for (const slow of ['mp_getCartList', 'mp_getRecommendGoods']) {
  test(slow + ' 后返回时仍过滤购物车中的同款，单独刷新推荐保留勾选', async () => {
    const { page, handlers } = mount();
    const gate = Promise.withResolvers();
    handlers[slow] = () => gate.promise;
    const load = page.onShow();
    await settle();
    assert.equal(page.data.loading, slow === 'mp_getCartList');
    assert.equal(page.data.recommendLoading, slow === 'mp_getRecommendGoods');
    gate.resolve();
    await load;
    assert.deepEqual(ids(page), ['a']);
    page.toggleAllCheck();
    await page.retryRecommend();
    assert.deepEqual(ids(page), ['a']);
    assert.equal(page.data.selectedCount, 1);
    assert.equal(page.data.totalPrice, '90.00');
  });
}

test('推荐卡按最低可选价展示，保留原价、云图和双层规格；加购后隐藏，清空后恢复', async () => {
  const { page, calls } = mount();
  await page.onShow();
  const [card] = page.data.recommendItems;
  assert.equal(card.unitPrice, '133.45');
  assert.equal(card.variablePrice, true);
  assert.equal(card.priceCents, 12345);
  assert.equal(card.price, 123.45);
  assert.equal(card.displayUrl, 'https://temp/a.png');
  page.onRecommendItemTap(event({ goodsId: 'a' }));
  assert.equal(page.data.editTotalPrice, '148.45');
  assert.equal(page.data.selectedSpec.filling2, fixed.filling2[0]);
  await page.onConfirmSpecEdit();
  assert.deepEqual(ids(page), []);
  assert.equal(page.data.cartItems.length, 2);
  for (const row of page.data.cartItems) {
    page.onRemove(event({ id: row._id }));
    await settle();
  }
  assert.equal(page.data.cartItems.length, 0);
  // 测试订单不计常购，清空后同销量按 ID 排序。初次、加购及两次成功删除各查询一次。
  assert.deepEqual(ids(page), ['a', 'b']);
  assert.equal(page.data.recommendItems[1].unitPrice, '90');
  assert.equal(page.data.recommendItems[1].variablePrice, false);
  assert.equal(calls.filter(name => name === 'mp_getRecommendGoods').length, 4);
});

test('同款还有其他规格时不推荐，最后一行删除失败时回滚推荐，重试失败不恢复旧候选', async () => {
  const { page, handlers } = mount();
  await page.onShow();
  const [item] = page.data.cartItems;
  page.calculateTotal([item, { ...item, _id: 'another' }]);
  page.onRemove(event({ id: item._id }));
  await settle();
  assert.deepEqual(ids(page), ['a']);
  handlers.mp_syncCart = () => { throw new Error('timeout'); };
  page.onRemove(event({ id: 'another' }));
  assert.deepEqual(ids(page), ['a', 'b']);
  await settle();
  assert.deepEqual(ids(page), ['a']);
  assert.ok(page.data.cartError);
  handlers.mp_getRecommendGoods = () => { throw new Error('timeout'); };
  await page.retryRecommend();
  await page.retryCart();
  assert.ok(page.data.recommendError);
  assert.deepEqual(ids(page), []);
});

test('推荐区默认展开，收起后刷新仍保持收起，再次点击恢复', async () => {
  const { page } = mount();
  await page.onShow();
  assert.equal(page.data.recommendCollapsed, false);
  page.toggleRecommendations();
  await page.retryRecommend();
  assert.equal(page.data.recommendCollapsed, true);
  page.toggleRecommendations();
  assert.equal(page.data.recommendCollapsed, false);
  assert.deepEqual(ids(page), ['a']);
});
