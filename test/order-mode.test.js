'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { setImmediate: settle } = require('node:timers/promises');
const { STORAGE_KEYS } = require('../miniprogram/constants/storage-keys');
const { readOrderMode, writeOrderMode } = require('../miniprogram/utils/order-mode');

test('取货偏好只读写约定的键和两种方式，异常或无缓存时默认自提', () => {
  const cache = new Map();
  const client = {
    getStorageSync: key => cache.get(key),
    setStorageSync: (key, value) => cache.set(key, value)
  };
  for (const value of [null, {}, 'DELIVERY', 'invalid', 1]) {
    cache.set(STORAGE_KEYS.ORDER_MODE, value);
    assert.equal(readOrderMode(client), 'pickup');
    assert.equal(writeOrderMode(value, client), false);
    assert.equal(cache.get(STORAGE_KEYS.ORDER_MODE), value);
  }
  for (const mode of ['delivery', 'pickup']) {
    assert.equal(writeOrderMode(mode, client), true);
    assert.equal(cache.get(STORAGE_KEYS.ORDER_MODE), mode);
    assert.equal(readOrderMode(client), mode);
  }
  const fail = () => { throw new Error('本地缓存不可用'); };
  for (const unavailable of [null, {}, { getStorageSync: fail, setStorageSync: fail }]) {
    assert.equal(readOrderMode(unavailable), 'pickup');
    assert.equal(writeOrderMode('delivery', unavailable), false);
  }
});

async function checkout(t, { mode, deliveryAvailable = true, addressesReady, quote }) {
  const oldWx = global.wx;
  const oldPage = global.Page;
  const file = require.resolve('../miniprogram/pages/checkout/checkout');
  t.after(() => {
    global.wx = oldWx;
    global.Page = oldPage;
    delete require.cache[file];
  });
  const config = { capabilities: { deliveryAvailable }, slots: [{ id: 'time-1' }], storeConfigVersion: 2 };
  const address = {
    _id: 'address-1', version: 1, isDefault: true,
    name: '示例', phone: '13800000000', province: '江苏省', city: '苏州市',
    district: '吴中区', street: '木渎镇', detail: '示例花园 101 室'
  };
  const orders = [];
  const messages = [];
  const cache = new Map([[STORAGE_KEYS.ORDER_MODE, mode]]);
  global.wx = {
    getStorageSync: key => cache.get(key),
    setStorageSync: (key, value) => cache.set(key, value),
    showToast: ({ title }) => messages.push(title),
    chooseAddress: ({ success }) => success({ userName: '小甜', detailInfoNew: '微信导入的地址' }),
    redirectTo() {},
    cloud: {
      async callFunction({ name, data }) {
        const ok = value => ({ result: { success: true, data: structuredClone(value) } });
        if (name === 'mp_getCartList') return ok([{ _id: 'cart-1', quantity: 2, priceCents: 2500 }]);
        if (name === 'mp_addressService') {
          await addressesReady;
          return ok({ addresses: [address] });
        }
        if (name === 'mp_orderService') {
          if (data.action === 'getConfig') return ok(config);
          if (data.action === 'quote') {
            const deliveryFeeCents = quote ? await quote() : 300;
            return ok({ route: { deliveryFeeCents }, storeConfigVersion: 2 });
          }
          if (data.action === 'create') {
            orders.push(data);
            return ok({ order: { _id: 'order-1' } });
          }
        }
        throw new Error('未预期请求 ' + name);
      }
    }
  };
  let page;
  global.Page = definition => {
    page = {
      ...definition,
      setData(patch, done) {
        for (const [key, value] of Object.entries(patch)) {
          const [field, child] = key.split('.');
          if (child) this.data[field][child] = value;
          else this.data[field] = value;
        }
        if (done) done();
      }
    };
  };
  delete require.cache[file];
  require(file);
  page.onLoad({ ids: 'cart-1' });
  page.onShow();
  await settle();
  assert.equal(page.data.error, '');
  const select = type => page.selectFulfillment({ currentTarget: { dataset: { type } } });
  return { page, select, orders, messages, config };
}

test('结算继承配送方式，仍须报价，订单沿用原有履约与地址字段', async t => {
  const { page, orders, messages } = await checkout(t, { mode: 'delivery' });
  assert.equal(page.data.fulfillmentType, 'DELIVERY');
  assert.equal(page.data.pickupConfirmationRequired, false);
  page.submitOrder();
  assert.equal(messages.at(-1), '请选择预约时段');
  page.onSlotChange({ detail: { value: '0' } });
  page.submitOrder();
  assert.equal(orders.length, 0);
  assert.equal(messages.at(-1), '请先获取配送报价');
  page.quoteDelivery();
  await settle();
  assert.equal(page.data.totalText, '53.00');
  page.submitOrder();
  await settle();
  assert.equal(orders.length, 1);
  assert.equal(orders[0].fulfillmentType, 'DELIVERY');
  assert.equal(orders[0].addressId, 'address-1');
  assert.equal('address' in orders[0], false);
  assert.equal('orderMode' in orders[0], false);
});

test('切换取货方式持久化，重复点击配送保留报价，改为自提清除运费', async t => {
  const { page, select } = await checkout(t, { mode: 'pickup' });
  assert.equal(page.data.fulfillmentType, 'STORE_PICKUP');
  select('DELIVERY');
  assert.equal(readOrderMode(), 'delivery');
  page.quoteDelivery();
  await settle();
  select('DELIVERY');
  select('other');
  assert.equal(page.data.totalText, '53.00');
  assert.equal(page.data.fulfillmentType, 'DELIVERY');
  select('STORE_PICKUP');
  assert.equal(readOrderMode(), 'pickup');
  assert.equal(page.data.route, null);
  assert.equal(page.data.totalText, '50.00');
});

test('配送不可用时保留原偏好，顾客明确确认自提才可提交', async t => {
  const { page, select, orders, messages } = await checkout(t, { mode: 'delivery', deliveryAvailable: false });
  assert.equal(page.data.fulfillmentType, 'STORE_PICKUP');
  assert.equal(page.data.pickupConfirmationRequired, true);
  page.onSlotChange({ detail: { value: 0 } });
  select('DELIVERY');
  page.submitOrder();
  assert.match(messages.at(-1), /确认自提/);
  assert.equal(orders.length, 0);
  assert.equal(readOrderMode(), 'delivery');
  select('STORE_PICKUP');
  assert.equal(page.data.pickupConfirmationRequired, false);
  assert.equal(readOrderMode(), 'pickup');
  page.submitOrder();
  await settle();
  assert.equal(orders.length, 1);
  assert.equal(orders[0].fulfillmentType, 'STORE_PICKUP');
  assert.equal('address' in orders[0] || 'addressId' in orders[0], false);
});

test('本地写入失败时重试仍保留当前选择，重新加载时核对最新配送能力', async t => {
  const { page, select, config } = await checkout(t, { mode: 'pickup' });
  global.wx.setStorageSync = () => { throw new Error('缓存写入失败'); };
  select('DELIVERY');
  assert.equal(readOrderMode(), 'pickup');
  page.retryCheckout();
  await settle();
  assert.equal(page.data.fulfillmentType, 'DELIVERY');
  config.capabilities.deliveryAvailable = false;
  page.retryCheckout();
  await settle();
  assert.equal(page.data.pickupConfirmationRequired, true);
  config.capabilities.deliveryAvailable = true;
  page.retryCheckout();
  await settle();
  assert.equal(page.data.fulfillmentType, 'DELIVERY');
  assert.equal(page.data.pickupConfirmationRequired, false);
});

for (const [action, choose, expectedDetail] of [
  ['点击临时地址', page => page.useTemporaryAddress(), ''],
  ['导入微信地址', page => page.chooseAddress(), '微信导入的地址'],
  ['手动填写', page => page.onAddressInput({
    currentTarget: { dataset: { field: 'detail' } }, detail: { value: '手写地址' }
  }), '手写地址']
]) {
  test('慢地址簿响应不能覆盖顾客已选的临时地址 · ' + action, async t => {
    const ready = Promise.withResolvers();
    const { page } = await checkout(t, { mode: 'delivery', addressesReady: ready.promise });
    assert.equal(page.data.addressBookLoading, true);
    choose(page);
    ready.resolve();
    await settle();
    assert.equal(page.data.addressBookLoading, false);
    assert.equal(page.data.savedAddressCount, 1);
    assert.equal(page.data.addressSource, 'temporary');
    assert.equal(page.data.address.detail, expectedDetail);
    assert.equal(page.data.selectedAddressId, '');
    assert.equal(page.data.selectedAddress, null);
  });
}

test('重算运费立即清除旧报价，等待和失败时不能下单，重试成功后可继续', async t => {
  const pending = Promise.withResolvers();
  const fees = [300, pending.promise, 500];
  const { page, orders, messages } = await checkout(t, { mode: 'delivery', quote: () => fees.shift() });
  page.onSlotChange({ detail: { value: 0 } });
  page.quoteDelivery();
  await settle();
  assert.equal(page.data.totalText, '53.00');

  page.quoteDelivery();
  page.quoteDelivery();
  assert.equal(page.data.quoting, true);
  page.submitOrder();
  assert.equal(orders.length, 0);
  assert.equal(page.data.route, null);
  assert.equal(page.data.totalText, '50.00');
  assert.equal(fees.length, 1);
  pending.reject(new Error('暂时无法计算配送费'));
  await settle();
  assert.equal(messages.at(-1), '暂时无法计算配送费');
  assert.equal(page.data.quoting, false);
  assert.equal(page.data.route, null);
  assert.equal(page.data.totalText, '50.00');
  page.submitOrder();
  assert.equal(orders.length, 0);

  page.quoteDelivery();
  await settle();
  assert.equal(page.data.totalText, '55.00');
  page.submitOrder();
  await settle();
  assert.equal(orders.length, 1);
});
