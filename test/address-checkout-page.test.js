'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

function loadCheckoutPage(wxStub) {
  const modulePath = path.resolve(__dirname, '../miniprogram/pages/checkout/checkout.js');
  const previousPage = global.Page;
  const previousWx = global.wx;
  let definition;
  global.wx = wxStub;
  global.Page = value => { definition = value; };
  delete require.cache[modulePath];
  require(modulePath);
  global.Page = previousPage;
  global.wx = previousWx;
  return definition;
}

function pageInstance(definition) {
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch, callback) {
      Object.entries(patch).forEach(([key, value]) => {
        const nested = key.match(/^([^.]+)\.(.+)$/);
        if (nested) this.data[nested[1]][nested[2]] = value;
        else this.data[key] = value;
      });
      if (callback) callback();
    }
  };
}

test('an in-flight quote cannot restore a route after the address changes', async () => {
  let resolveQuote;
  const wxStub = {
    cloud: {
      callFunction: () => new Promise(resolve => { resolveQuote = resolve; })
    },
    showToast() {}
  };
  const definition = loadCheckoutPage(wxStub);
  const page = pageInstance(definition);
  page._pageActive = true;
  page._quoteSequence = 0;
  page.data.address = {
    name: '张三', phone: '13800138000', province: '江苏省', city: '苏州市',
    district: '吴中区', street: '', detail: '原地址 101'
  };

  const previousWx = global.wx;
  global.wx = wxStub;
  try {
    page.quoteDelivery();
    page.onAddressInput({ currentTarget: { dataset: { field: 'detail' } }, detail: { value: '新地址 202' } });
    resolveQuote({ result: { success: true, data: { route: { deliveryFeeCents: 300 } } } });
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(page.data.route, null);
    assert.equal(page.data.quoting, false);
  } finally {
    global.wx = previousWx;
  }
});

test('结算拒绝无效、缺失或重复记录，刷新回有效数据后按分汇总', async t => {
  const oldWx = global.wx;
  t.after(() => { global.wx = oldWx; });
  const item = { _id: 'a', priceCents: 150, quantity: 2 };
  let rows = [item, item];
  global.wx = { cloud: { callFunction: async ({ name }) => ({
    result: { success: true, data: name === 'mp_getCartList' ? rows : { slots: [] } }
  }) } };
  const page = pageInstance(loadCheckoutPage(global.wx));
  page._pageActive = true;
  page.data.cartItemIds = [];
  await page.loadCheckoutData();
  assert.match(page.data.error, /结算商品无效/);
  page.data.cartItemIds = ['a', 'b'];
  await page.loadCheckoutData();
  assert.match(page.data.error, /商品已变更/);
  rows = [item, { _id: 'b', quantity: 1, price: null }];
  await page.loadCheckoutData();
  assert.match(page.data.error, /价格或数量异常/);
  rows[1].price = '0.20';
  page.retryCheckout();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.error, '');
  assert.equal(page.data.totalText, '3.20');
});
