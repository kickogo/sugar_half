'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: settle } = require('node:timers/promises');
const { createMock } = require('../preview/mock');
const { OFFERS } = require('../backend/club/benefitService/catalog');
const { cakeSpec } = require('../miniprogram/utils/catalog-maintenance');
const { consumeAddon } = require('../miniprogram/utils/checkout-addon');

const change = value => ({ detail: { value } });
const layer = (key, value) => ({ ...change(value), currentTarget: { dataset: { layer: key } } });

// 同一个微信运行时加载购物车和结算页。只替换页面容器、导航及云请求传输。
async function fixture(t) {
  const { Page, wx } = global;
  const cartPath = require.resolve('../miniprogram/pages/cart/cart');
  const checkoutPath = require.resolve('../miniprogram/pages/checkout/checkout');
  t.after(() => {
    global.Page = Page;
    global.wx = wx;
    delete require.cache[cartPath];
    delete require.cache[checkoutPath];
    consumeAddon([]);
  });
  const offer = {
    goodsId: 'extra', name: '小蛋糕', status: 1, priceCents: 5800,
    addonEnabled: true, addonPriceCents: 1200,
    specConfig: { ...cakeSpec(), size: [{ name: '4寸', priceDeltaCents: 350 }], filling: ['香草', '芋泥'], filling2: ['草莓', '蓝莓'] }
  };
  const original = { goodsId: 'cake', name: '生日蛋糕', status: 1, priceCents: 20000, specConfig: cakeSpec() };
  const mock = createMock({ goods: [offer, original], offers: OFFERS, now: () => Date.UTC(2026, 11, 28) });
  const dialogs = [], routes = [], toasts = [], calls = [];
  const overrides = {};
  global.wx = {
    showModal(options) { dialogs.push(options); },
    navigateTo(options) { routes.push(options); },
    redirectTo() {},
    showToast({ title }) { toasts.push(title); },
    cloud: {
      async callFunction(request) {
        calls.push(structuredClone(request));
        const response = mock(request);
        const override = overrides[request.data?.action];
        return override ? override(response) : response;
      }
    }
  };
  function mount(file) {
    let page;
    global.Page = definition => { page = definition; };
    delete require.cache[file];
    require(file);
    page.setData = (patch, done) => { Object.assign(page.data, patch); done?.(); };
    return page;
  }
  const cart = mount(cartPath);
  await cart.onShow();
  const ids = cart.data.cartItems[0]._id;
  const tap = () => cart.onRecommendItemTap({ currentTarget: { dataset: { goodsId: offer.goodsId } } });
  function confirm() {
    cart.toggleAllCheck();
    tap();
    dialogs.at(-1).success({ confirm: true });
    return routes.at(-1);
  }
  async function checkout(route, selected = ids) {
    if (route) {
      assert.equal(route.url, '/pages/checkout/checkout?ids=' + encodeURIComponent(ids));
      route.success();
      route.complete();
      cart.onHide();
    }
    const page = mount(checkoutPath);
    page.onLoad({ ids: selected });
    page.onShow();
    await settle();
    return page;
  }
  const requests = key => calls.filter(req => req.name === key || req.data?.action === key).map(req => req.data);
  return { offer, overrides, cart, dialogs, routes, toasts, tap, confirm, checkout, requests, mock };
}

test('加价购必须先勾选主商品，取消弹窗不跳转、不写购物车、不带入普通结算', async t => {
  const { cart, dialogs, routes, toasts, tap, checkout, requests } = await fixture(t);
  assert.equal(cart.data.recommendItems[0].unitPrice, '15.50');
  tap();
  assert.match(toasts.at(-1), /勾选/);
  assert.equal(dialogs.length, 0);
  cart.toggleAllCheck();
  tap();
  assert.match(dialogs[0].content, /小蛋糕.*15\.50.*4寸/);
  dialogs[0].success({ confirm: false });
  assert.equal(routes.length, 0);
  assert.equal(cart.data.showSpecPopup, false);
  cart.goToCheckout();
  const page = await checkout(routes[0]);
  assert.equal(page.data.selectedAddon, null);
  assert.equal(page.data.subtotalText, '200.00');
  assert.equal(requests('mp_syncCart').length, 0);
});

test('确认后结算页重新核对活动价和双层规格，改口味再返回仍只计一件，可以取消', async t => {
  const { confirm, checkout, requests, mock } = await fixture(t);
  const page = await checkout(confirm());
  assert.equal(page.data.clubError, '');
  assert.equal(requests('club.addons').length, 1);
  assert.equal(page.data.addonIndex, 1);
  assert.equal(page.data.selectedAddon.goodsId, 'extra');
  assert.equal(page.data.selectedAddon.quantity, 1);
  assert.equal(page.data.subtotalText, '215.50');
  assert.equal(page.data.clubQuote.subtotalCents, 21550);
  assert.deepEqual(page.data.addonLayers.map(row => row.key), ['filling', 'filling2']);
  await page.selectAddonLayer(layer('filling', 1));
  await page.selectAddonLayer(layer('filling2', 1));
  page.onHide();
  page.onShow();
  await settle();
  assert.equal(page.data.selectedAddon.spec.filling, '芋泥');
  assert.equal(page.data.selectedAddon.spec.filling2, '蓝莓');
  assert.deepEqual(page.data.addonLayers.map(row => row.index), [1, 1]);
  assert.equal(page.data.clubQuote.subtotalCents, 21550);
  assert.deepEqual(requests('club.quote').at(-1).addon, page.data.selectedAddon);
  await page.selectAddon(change('1'));
  assert.deepEqual(page.data.addonLayers.map(row => row.index), [1, 1]);
  assert.equal(page.data.selectedAddon.spec.filling2, '蓝莓');
  await page.selectAddon(change('0'));
  assert.equal(page.data.selectedAddon, null);
  assert.equal(page.data.clubQuote.subtotalCents, 20000);
  assert.equal('addon' in requests('club.quote').at(-1), false);
  await page.loadClub();
  assert.equal(page.data.selectedAddon, null);
  assert.equal(requests('mp_syncCart').length, 0);
  assert.deepEqual(mock({ name: 'mp_getCartList' }).result.data.map(item => item.goodsId), ['cake']);
});

test('单层加价购显示活动尺寸，夹心可改，刷新后保留选择且不影响活动价', async t => {
  const { cart, offer, confirm, checkout, requests } = await fixture(t);
  delete offer.specConfig.filling2;
  await cart.retryRecommend();
  const page = await checkout(confirm());
  assert.match(page.data.addons[page.data.addonIndex].name, /4寸/);
  assert.deepEqual(page.data.addonLayers.map(row => row.label), ['夹心']);
  await page.selectAddonLayer(layer('filling', 1));
  await page.loadClub();
  assert.equal(page.data.selectedAddon.spec.filling, '芋泥');
  assert.equal(page.data.selectedAddon.spec.filling2, undefined);
  assert.equal(page.data.addonLayers[0].index, 1);
  assert.equal(page.data.clubQuote.subtotalCents, 21550);
  assert.deepEqual(requests('club.quote').at(-1).addon, page.data.selectedAddon);
});

test('购物车重新加载推荐时，不接受旧活动卡片的点击或延迟确认', async t => {
  const { cart, dialogs, routes, tap } = await fixture(t);
  cart.toggleAllCheck();
  tap();
  const pending = cart.retryRecommend();
  tap();
  assert.equal(dialogs.length, 1);
  dialogs[0].success({confirm:true});
  assert.equal(routes.length, 0);
  await pending;
  tap();
  assert.equal(dialogs.length, 2);
});

test('加价购仅作用于本次跳转，离开后同一购物车正常结算不重放', async t => {
  const { cart, confirm, checkout, routes, requests } = await fixture(t);
  const first = await checkout(confirm());
  assert.equal(first.data.selectedAddon.goodsId, 'extra');
  first.onUnload();
  await cart.onShow();
  assert.equal(cart.data.selectedCount, 1);
  cart.goToCheckout();
  const second = await checkout(routes.at(-1));
  assert.equal(second.data.selectedAddon, null);
  assert.equal(second.data.clubQuote.subtotalCents, 20000);
  assert.equal(requests('mp_syncCart').length, 0);
});

test('导航失败或结算商品不匹配时清除待确认活动', async t => {
  const { confirm, checkout, cart, toasts } = await fixture(t);
  const failed = confirm();
  failed.fail();
  failed.complete();
  assert.match(toasts.at(-1), /无法打开结算/);
  assert.equal((await checkout()).data.selectedAddon, null);
  cart.toggleAllCheck();
  const wrong = await checkout(confirm(), 'not-this-cart');
  assert.match(wrong.data.error, /购物车商品已变更/);
  assert.equal((await checkout()).data.selectedAddon, null);
});

for (const [label, alter] of [
  ['活动变价', offer => { offer.addonPriceCents += 100; }],
  ['活动下架', offer => { offer.status = 0; }],
  ['下层口味失效', offer => { offer.specConfig.filling2 = ['芒果']; }],
  ['活动价格失效', (_, overrides) => { overrides['club.addons'] = response => {
    response.result.data.items[0].priceCents = 1000;
    return response;
  }; }],
  ['活动读取失败', (_, overrides) => { overrides['club.addons'] = () => { throw new Error('模拟请求失败'); }; }]
]) {
  test(label + '时结算仅保留主商品，提示重新选择且不按原价加购', async t => {
    const { offer, overrides, confirm, checkout, toasts, requests } = await fixture(t);
    const route = confirm();
    alter(offer, overrides);
    const page = await checkout(route);
    if (label === '活动读取失败') {
      assert.match(toasts.at(-1), /加价购读取失败/);
      assert.equal(page.data.addonUnavailable, true);
      await page.loadClub();
      assert.equal(page.data.addonUnavailable, true);
      delete overrides['club.addons'];
      await page.loadClub();
      assert.equal(page.data.addonUnavailable, false);
      assert.equal(page.data.addons.length, 2);
    } else assert.match(toasts.at(-1), /加价购.*重新选择/);
    assert.equal(page.data.addonIndex, 0);
    assert.equal(page.data.selectedAddon, null);
    assert.equal(page.data.clubQuote.subtotalCents, 20000);
    assert.equal('addon' in requests('club.quote').at(-1), false);
    assert.equal(requests('mp_syncCart').length, 0);
  });
}

for (const [label, alter] of [
  ['活动失效', offer => { offer.addonEnabled = false; }],
  ['加购规格失效', offer => { offer.specConfig.filling2 = ['桃子']; }]
]) {
  test('下单时' + label + '应清除旧报价并允许重新核对活动', async t => {
    const { offer, confirm, checkout, requests } = await fixture(t);
    const page = await checkout(confirm());
    page.onSlotChange(change(0));
    alter(offer);
    page.submitOrder();
    await settle();
    assert.equal(page.data.submitting, false);
    assert.equal(page.data.clubQuote, null);
    assert.match(page.data.clubError, /加价购/);
    page.submitOrder();
    assert.equal(requests('create').length, 1);
    await page.loadClub();
    assert.equal(page.data.selectedAddon, null);
    assert.equal(page.data.clubQuote.subtotalCents, 20000);
    assert.equal('addon' in requests('club.quote').at(-1), false);
  });
}

test('结算关闭会员营销时给出明确提示，不调用活动或会员报价接口', async t => {
  const { confirm, checkout, overrides, toasts, requests } = await fixture(t);
  overrides.getConfig = response => {
    response.result.data.capabilities.clubEnabled = false;
    return response;
  };
  const page = await checkout(confirm());
  assert.match(toasts.at(-1), /加价购暂不可用/);
  assert.equal(page.data.selectedAddon, null);
  assert.equal(page.data.subtotalText, '200.00');
  assert.equal(requests('club.addons').length, 0);
  assert.equal(requests('club.quote').length, 0);
});

test('模拟下单时只提交一次活动意图，按服务端重算的单价和选中的双层口味生成快照', async t => {
  const { confirm, checkout, mock, requests } = await fixture(t);
  const page = await checkout(confirm());
  await page.selectAddonLayer(layer('filling2', 1));
  page.onSlotChange(change(0));
  page.submitOrder();
  page.submitOrder();
  await settle();
  const creations = requests('create');
  assert.equal(creations.length, 1);
  assert.deepEqual(Object.keys(creations[0].addon).sort(), ['goodsId', 'quantity', 'spec']);
  assert.equal(requests('mp_syncCart').length, 0);
  const [order] = mock({ name: 'mp_orderService', data: { action: 'list' } }).result.data.orders;
  assert.equal(order.items.length, 2);
  const addons = order.items.filter(row => row.addon);
  assert.equal(addons.length, 1);
  assert.equal(addons[0].unitPriceCents, 1550);
  assert.equal(addons[0].spec.filling, '香草');
  assert.equal(addons[0].spec.filling2, '蓝莓');
});
