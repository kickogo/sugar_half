'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const flush = () => new Promise(resolve => setImmediate(resolve));
const ok = data => ({ result: { success: true, data } });
const fail = code => ({ result: { success: false, code, errMsg: '请重新确认' } });
const change = value => ({ detail: { value } });
const fulfillment = type => ({ currentTarget: { dataset: { type } } });
const coupon = {
  _id: 'valid', clubVersion: 1, status: 'ACTIVE', benefitCode: 'private',
  itemSnapshot: { kind: 'coupon', faceValue: 15, title: '15元券', desc: '满100元可用' }
};
const address = {
  _id: 'addr', isDefault: true, version: 1, name: '测试', phone: '',
  province: '', city: '', district: '', street: '', detail: '门牌号'
};

function price(request, overrides = {}) {
  const deliveryFeeCents = request.fulfillmentType === 'DELIVERY' ? 500 : 0;
  const couponCents = request.club.benefitId ? 1500 : 0;
  const balanceUsedCents = request.club.useBalance ? 1234 : 0;
  const totalPriceCents = 19200 + deliveryFeeCents - couponCents - balanceUsedCents;
  return ok({
    level: 2, subtotalCents: 20000, discountCents: 800, deliveryFeeCents, couponCents, balanceUsedCents,
    totalPriceCents, rateTenths: 12, earnedScores: Math.floor(Math.floor(totalPriceCents / 100) * 1.2),
    earnedGrowth: Math.floor(totalPriceCents / 1000), ...overrides
  });
}

// 沿用页面、服务和数据校验逻辑，只替换微信运行时。所有请求均在进程内完成。
async function checkout(t, overrides = {}) {
  const path = require.resolve('../miniprogram/pages/checkout/checkout');
  const { Page, wx } = global;
  t.after(() => {
    global.Page = Page;
    global.wx = wx;
    delete require.cache[path];
  });
  const calls = [], redirects = [], toasts = [];
  const requests = action => calls.filter(call => call.action === action);
  const handlers = {
    mp_getCartList: () => ok([{ _id: 'cart-1', priceCents: 10000, quantity: 2 }]),
    getConfig: () => ok({
      capabilities: { clubEnabled: true, deliveryAvailable: true, paymentAvailable: false },
      storeConfigVersion: 3, slots: [{ id: 'slot' }]
    }),
    list: () => ok({ addresses: [] }),
    'club.summary': () => ok({ enabled: true, memberStatus: 'ACTIVE', balanceCents: 1234, level: 2, growth: 30, scores: 1 }),
    listBenefits: () => ok({ items: [coupon] }),
    'club.quote': request => price(request),
    quote: () => ok({ route: { deliveryFeeCents: 500 }, storeConfigVersion: 4 }),
    create: () => ok({ order: { _id: 'order-1' } }),
    ...overrides
  };
  let page;
  global.Page = definition => { page = definition; };
  global.wx = {
    showToast: options => toasts.push(options.title),
    redirectTo: options => redirects.push(options.url),
    cloud: {
      async callFunction({ name, data }) {
        const action = data.action || name;
        calls.push(structuredClone({ action, ...data }));
        return handlers[action](data);
      }
    }
  };
  delete require.cache[path];
  require(path);
  page.setData = (patch, callback) => {
    for (const [key, value] of Object.entries(patch)) {
      const [field, child] = key.split('.');
      if (child) page.data[field][child] = value;
      else page.data[field] = value;
    }
    if (callback) callback();
  };
  page.onLoad({ ids: 'cart-1' });
  page.onShow();
  await flush();
  page.onSlotChange(change(0));
  return { page, handlers, requests, redirects, toasts };
}

test('分页只允许当前可用的新版代金券，下单提交已确认的券、余额与分金额', async t => {
  const { page, requests, redirects } = await checkout(t, {
    listBenefits: ({ cursor }) => cursor ? ok({ items: [coupon] }) : ok({
      items: [
        { ...coupon, _id: 'locked', status: 'LOCKED' },
        { ...coupon, _id: 'used', status: 'USED' },
        { ...coupon, _id: 'old', clubVersion: 0 },
        { ...coupon, _id: 'cake', itemSnapshot: { kind: 'coupon', faceValue: null } },
        { ...coupon, _id: 'bag', itemSnapshot: { kind: 'goods', faceValue: 15 } }
      ], hasMore: true, nextCursor: 'second'
    })
  });
  assert.deepEqual(requests('listBenefits').map(row => row.cursor), [undefined, 'second']);
  assert.deepEqual(page.data.coupons.map(row => row.id), ['', 'valid']);
  assert.doesNotMatch(JSON.stringify(page.data.coupons), /private/);
  assert.equal(page.data.totalText, '192.00');
  await page.selectCoupon(change('1'));
  assert.equal(page.data.totalText, '177.00');
  await page.toggleBalance();
  assert.equal(page.data.totalText, '164.66');
  assert.equal(page.data.clubQuote.balance, '12.34');
  assert.equal(page.data.clubQuote.coupon, '15.00');
  assert.equal(page.data.clubQuote.discount, '8.00');
  page.submitOrder();
  page.submitOrder();
  await page.toggleBalance();
  await page.selectCoupon(change(0));
  await flush();
  assert.equal(requests('create').length, 1);
  const [order] = requests('create');
  assert.deepEqual(order.club, { benefitId: 'valid', useBalance: true, expectedTotalCents: 16466 });
  assert.deepEqual(order.cartItemIds, ['cart-1']);
  assert.deepEqual(order.scheduleSlot, { id: 'slot' });
  assert.equal(order.fulfillmentType, 'STORE_PICKUP');
  assert.equal(order.storeConfigVersion, 3);
  assert.equal('address' in order || 'addressId' in order, false);
  assert.deepEqual(redirects, ['/pages/order-detail/order-detail?id=order-1']);
});

test('切换余额使旧报价失效，报价中不能提交，晚到的旧金额与错误均不覆盖最新结果', async t => {
  const { page, handlers, requests } = await checkout(t);
  const waiting = [];
  handlers['club.quote'] = request => new Promise(resolve => waiting.push({ resolve, request }));
  const first = page.selectCoupon(change(1));
  const second = page.toggleBalance();
  const third = page.toggleBalance();
  page.submitOrder();
  assert.equal(requests('create').length, 0);
  assert.equal(page.data.clubQuote, null);
  waiting[2].resolve(price(waiting[2].request));
  await third;
  waiting[1].resolve(price(waiting[1].request));
  waiting[0].resolve(fail('CLUB_PRICE_INVALID'));
  await Promise.all([first, second]);
  assert.equal(page.data.totalText, '177.00');
  assert.equal(page.data.clubError, '');
  assert.equal(page.data.useBalance, false);
  const pending = page.toggleBalance();
  page.onHide();
  waiting[3].resolve(price(waiting[3].request));
  await pending;
  assert.equal(page.data.clubQuote, null);
});

test('配送须先获得路线，再用地址簿 ID 和新门店版本报价。临时地址变更会清除旧报价', async t => {
  const { page, requests } = await checkout(t, { list: () => ok({ addresses: [address] }) });
  page.selectFulfillment(fulfillment('DELIVERY'));
  assert.equal(page.data.clubQuote, null);
  page.submitOrder();
  assert.equal(requests('create').length, 0);
  page.quoteDelivery();
  await flush();
  const saved = requests('club.quote').at(-1);
  assert.equal(saved.addressId, 'addr');
  assert.equal(saved.storeConfigVersion, 4);
  assert.equal('address' in saved, false);
  assert.equal(page.data.totalText, '197.00');
  page.setTemporaryAddress({ address: { detail: 'A' } });
  page.quoteDelivery();
  page.onAddressInput({ currentTarget: { dataset: { field: 'detail' } }, detail: { value: 'B' } });
  await flush();
  assert.equal(page.data.route, null);
  assert.equal(page.data.clubQuote, null);
  page.quoteDelivery();
  await flush();
  await page.toggleBalance();
  const temporary = requests('club.quote').at(-1);
  assert.equal('addressId' in temporary, false);
  assert.deepEqual(temporary.address, { detail: 'B' });
  page.submitOrder();
  await flush();
  const [order] = requests('create');
  assert.deepEqual(order.address, temporary.address);
  assert.equal('addressId' in order, false);
  assert.equal(order.storeConfigVersion, 4);
  assert.equal(order.club.expectedTotalCents, 18466);
});

test('报价失败或金额与商品、配送费不一致时阻止下单，服务器拒绝的价格须重新确认', async t => {
  const { page, requests, handlers, redirects } = await checkout(t);
  for (const respond of [
    () => fail('CLUB_COUPON_UNAVAILABLE'),
    () => Promise.reject(new Error('offline')),
    request => price(request, { subtotalCents: 19000, totalPriceCents: 18200 }),
    request => price(request, { deliveryFeeCents: 500, totalPriceCents: 19700 }),
    request => price(request, { totalPriceCents: 1 })
  ]) {
    handlers['club.quote'] = respond;
    await page.refreshPrice();
    assert.ok(page.data.clubError);
    assert.equal(page.data.clubQuote, null);
    page.submitOrder();
    assert.equal(requests('create').length, 0);
  }
  handlers['club.quote'] = request => price(request);
  handlers.create = () => fail('CLUB_PRICE_CHANGED');
  await page.loadClub();
  page.submitOrder();
  await flush();
  assert.ok(page.data.clubError);
  assert.equal(page.data.clubQuote, null);
  page.submitOrder();
  assert.equal(requests('create').length, 1);
  assert.deepEqual(redirects, []);
});

test('刷新会员权益失败后即使切换取货方式、余额或优惠券也不能恢复旧报价', async t => {
  const { page, handlers, requests } = await checkout(t);
  await page.toggleBalance();
  await page.selectCoupon(change(1));
  const previous = handlers['club.summary'];
  handlers['club.summary'] = () => fail('CLUB_FAILED');
  await page.loadClub();
  assert.ok(page.data.clubError);
  assert.equal(page.data.clubQuote, null);
  page.selectFulfillment(fulfillment('DELIVERY'));
  page.selectFulfillment(fulfillment('STORE_PICKUP'));
  await page.toggleBalance();
  await page.selectCoupon(change(0));
  await flush();
  page.submitOrder();
  assert.equal(requests('create').length, 0);
  assert.equal(page.data.clubQuote, null);
  assert.ok(page.data.clubError);
  handlers['club.summary'] = previous;
  handlers.listBenefits = () => ok({ items: [] });
  await page.loadClub();
  assert.equal(page.data.benefitId, '');
  assert.ok(page.data.clubQuote);
});

test('连续刷新时过时的领券列表不会覆盖暂停会员的新状态，失效游标不会继续翻页', async t => {
  const { page, handlers, requests } = await checkout(t);
  await page.selectCoupon(change(1));
  await page.toggleBalance();
  let finish;
  handlers.listBenefits = () => new Promise(resolve => { finish = resolve; });
  const stale = page.loadClub();
  page.submitOrder();
  assert.equal(requests('create').length, 0);
  handlers.listBenefits = () => ok({ items: [coupon] });
  handlers['club.summary'] = () => ok({ enabled: true, memberStatus: 'SUSPENDED', balanceCents: 1234 });
  handlers['club.quote'] = request => price(request, {
    level: 1, discountCents: 0, totalPriceCents: 20000, earnedScores: 0, earnedGrowth: 0
  });
  await page.loadClub();
  finish(ok({ items: [coupon], hasMore: true, nextCursor: 'stale' }));
  await stale;
  assert.equal(requests('listBenefits').length, 3);
  assert.equal(page.data.canUseBalance, false);
  assert.equal(page.data.useBalance, false);
  assert.equal(page.data.benefitId, '');
  assert.deepEqual(page.data.coupons.map(row => row.id), ['']);
  assert.deepEqual(requests('club.quote').at(-1).club, { benefitId: '', useBalance: false });
  handlers.listBenefits = () => ok({ items: [coupon], hasMore: true, nextCursor: 'repeated' });
  await page.loadClub();
  assert.equal(requests('listBenefits').length, 5);
  assert.ok(page.data.clubError);
  assert.equal(page.data.clubQuote, null);
  page.submitOrder();
  assert.equal(requests('create').length, 0);
});

test('重新计算配送失败时旧会员价和路线失效，重新报价后才可带已存地址提交', async t => {
  const { page, handlers, requests } = await checkout(t, { list: () => ok({ addresses: [address] }) });
  page.selectFulfillment(fulfillment('DELIVERY'));
  page.quoteDelivery();
  await flush();
  assert.equal(page.data.totalText, '197.00');
  const route = handlers.quote;
  handlers.quote = () => fail('DELIVERY_UNAVAILABLE');
  page.quoteDelivery();
  await flush();
  page.submitOrder();
  assert.equal(page.data.route, null);
  assert.equal(page.data.clubQuote, null);
  assert.equal(requests('create').length, 0);
  handlers.quote = route;
  page.quoteDelivery();
  await flush();
  page.submitOrder();
  await flush();
  const [order] = requests('create');
  assert.equal(order.addressId, 'addr');
  assert.equal('address' in order, false);
  assert.equal(order.club.expectedTotalCents, 19700);
});

test('旧门店未开通会员能力时不查询会员服务，保留原订单入参', async t => {
  const { page, requests } = await checkout(t, {
    getConfig: () => ok({ capabilities: {}, storeConfigVersion: 7, slots: [{ id: 'slot' }] })
  });
  assert.equal(page.data.totalText, '200.00');
  page.submitOrder();
  await flush();
  for (const action of ['club.summary', 'listBenefits', 'club.quote']) assert.equal(requests(action).length, 0);
  assert.equal('club' in requests('create')[0], false);
});
