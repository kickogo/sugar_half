'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { initialShopContact, shopContactMethods } = require('../miniprogram/utils/shop-contact');

function setup(t, { qr = '', phone = '', response } = {}) {
  const original = global.wx;
  const calls = [];
  global.wx = {
    getPublishedDecoration() { return { wechatQr: qr }; },
    cloud: {
      callFunction(request) {
        calls.push(request);
        return response || Promise.resolve({ result: { success: true, data: { config: { version: 1, phone } } } });
      }
    },
    makePhoneCall(data) { calls.push({ phoneNumber: data.phoneNumber }); }
  };
  t.after(() => { global.wx = original; });
  const page = {
    data: { ...initialShopContact },
    setData(patch) { Object.assign(this.data, patch); },
    ...shopContactMethods
  };
  return { page, calls };
}

test('联系门店弹窗读取已发布二维码和电话，只提供可拨号操作', async t => {
  const { page, calls } = setup(t, { qr: '/image/brand/store-wechat.png', phone: '0512-12345678' });
  await page.onShopContact();
  assert.equal(page.data.shopContactOpen, true);
  assert.equal(page.data.shopContactQr, '/image/brand/store-wechat.png');
  assert.equal(page.data.shopContactPhone, '0512-12345678');
  page.onShopPhone();
  assert.deepEqual(calls.at(-1), { phoneNumber: '0512-12345678' });
  page.onCloseShopContact();
  assert.equal(page.data.shopContactOpen, false);
  assert.equal(page._shopContactRequest, null);
});

test('关闭弹窗后迟到的门店电话响应不能重开或覆盖弹窗', async t => {
  let resolve;
  const { page } = setup(t, {
    qr: '/image/brand/store-wechat.png',
    response: new Promise(done => { resolve = done; })
  });
  const pending = page.onShopContact();
  page.onCloseShopContact();
  resolve({ result: { success: true, data: { config: { version: 1, phone: '0512-12345678' } } } });
  await pending;
  assert.equal(page.data.shopContactOpen, false);
  assert.equal(page.data.shopContactPhone, '');
});

test('电话未配置时不能发起空号码呼叫', async t => {
  const { page, calls } = setup(t);
  await page.onShopContact();
  page.onShopPhone();
  assert.equal(calls.some(call => 'phoneNumber' in call), false);
  assert.equal(page.data.shopContactQr, '');
});
