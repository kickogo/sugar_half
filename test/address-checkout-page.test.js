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
