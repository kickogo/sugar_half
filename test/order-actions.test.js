'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: settle } = require('node:timers/promises');

const cancel = { currentTarget: { dataset: { action: 'cancel' } } };
const ok = data => ({ result: { success: true, data } });

function setup(t, write = async () => ok({})) {
  const file = require.resolve('../miniprogram/pages/order-detail/order-detail');
  const original = { Page: global.Page, wx: global.wx };
  t.after(() => {
    Object.assign(global, original);
    delete require.cache[file];
  });
  const result = {
    order: { _id: 'ord1', status: 'PENDING_PAY', totalPriceCents: 4200, allowedActions: ['startPayment', 'cancel'] },
    capabilities: { paymentAvailable: true },
    refund: { status: 'NONE', canRequest: false }
  };
  const calls = [], prompts = [], toasts = [];
  global.wx = {
    showModal(options) { prompts.push(options); },
    showToast({ title }) { toasts.push(title); },
    cloud: {
      async callFunction({ data }) {
        calls.push(data);
        return data.action === 'detail' ? ok(structuredClone(result)) : write(data);
      }
    }
  };
  let page;
  global.Page = definition => {
    page = { ...definition, setData(patch) { Object.assign(this.data, patch); } };
  };
  delete require.cache[file];
  require(file);
  page.onLoad({ id: 'ord1' });
  return { page, result, calls, prompts, toasts };
}

test('无效订单号不发起查询，返回了其他订单时不显示内容也不能操作', async t => {
  const { page, result, calls, prompts } = setup(t);
  page.onLoad({ id: '%ZZ' });
  await page.onShow();
  assert.match(page.data.error, /标识/);
  assert.equal(calls.length, 0);
  page.onLoad({ id: 'ord1' });
  result.order._id = 'another';
  await page.onShow();
  assert.match(page.data.error, /不匹配/);
  assert.equal(page.data.order, null);
  page.pay();
  page.operate(cancel);
  page.requestRefund();
  assert.equal(prompts.length, 0);
  assert.equal(calls.length, 1);
});

test('历史订单支持缺失时间线与金额，无效权限标记不会开放付款与退款', async t => {
  const { page, result, calls, prompts } = setup(t);
  delete result.order.totalPriceCents;
  result.order.allowedActions = ['requestRefund', 'startPayment'];
  result.refund.canRequest = true;
  await page.onShow();
  assert.deepEqual(page.data.order.statusHistory, []);
  assert.equal(page.data.order.totalText, '--');
  assert.equal(page.data.refund.amountText, '--');
  assert.equal(page.data.order.canPay, false);
  assert.equal(page.data.order.canRefund, false);
  result.order.totalPriceCents = 100;
  result.capabilities.paymentAvailable = 'false';
  result.refund.canRequest = 'false';
  await page.loadDetail();
  page.requestRefund();
  page.pay();
  assert.equal(calls.length, 2);
  assert.equal(prompts.length, 0);
});

test('取消订单必须确认，旧弹窗、连点和篡改动作不能执行，重试复用操作编号', async t => {
  const { page, calls, prompts } = setup(t, () => Promise.reject(new Error('网络暂不可用')));
  await page.onShow();
  page.operate({ currentTarget: { dataset: { action: 'advance' } } });
  assert.equal(prompts.length, 0);
  page.operate(cancel);
  page.operate(cancel);
  page.pay();
  assert.equal(prompts.length, 1);
  prompts[0].success({ confirm: false });
  assert.equal(calls.length, 1);
  page.operate(cancel);
  page.onHide();
  await page.onShow();
  page.operate(cancel);
  prompts[1].success({ confirm: true });
  prompts[1].complete();
  assert.equal(calls.length, 2);
  prompts[2].success({ confirm: true });
  prompts[2].success({ confirm: true });
  page.pay();
  assert.equal(calls.length, 3);
  await settle();
  page.operate(cancel);
  prompts[3].success({ confirm: true });
  await settle();
  assert.equal(calls[2].orderAction, 'cancel');
  assert.ok(calls[2].eventId);
  assert.deepEqual(calls[3], calls[2]);
});

test('退款弹窗过期后无法提交，原因按字符限制为八十字', async t => {
  const { page, result, prompts, calls, toasts } = setup(t);
  result.order.status = 'PAID';
  result.order.allowedActions = ['requestRefund'];
  result.refund.canRequest = true;
  await page.onShow();
  page.requestRefund();
  await page.loadDetail();
  prompts[0].success({ confirm: true });
  page.requestRefund();
  prompts[1].success({ confirm: true, content: '甜'.repeat(81) });
  assert.match(toasts[0], /80/);
  assert.equal(calls.length, 2);
  page.requestRefund();
  prompts[2].success({ confirm: true, content: '甜'.repeat(80) });
  assert.equal(calls[2].action, 'refund.request');
  assert.equal(calls[2].reason.length, 80);
  await settle();
});
