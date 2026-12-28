'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { compile } = require('../preview/compile-wxml');
const { ENV_ID } = require('../miniprogram/services/cloud');
const config = require('../tools/wechat-cloud-check/project.config.json');
const file = path.resolve(__dirname, '../tools/wechat-cloud-check/miniprogram/pages/check/check');

function create({ appId = config.appid, init, call } = {}) {
  let page;
  const sent = [];
  const copies = [];
  const wx = {
    getAccountInfoSync: () => ({ miniProgram: { appId } }),
    getSystemInfoSync: () => ({ platform: 'devtools', SDKVersion: '3.15.2' }),
    cloud: {
      init(options) { sent.push({ ...options }); if (init) return init(); },
      callFunction(options) { sent.push(structuredClone(options)); return call(options); }
    },
    setClipboardData({ data }) { copies.push(data); }
  };
  vm.runInNewContext(fs.readFileSync(file + '.js', 'utf8'), { wx, Page(value) { page = value; } });
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad();
  return { page, sent, copies };
}

test('独立微信工程与主项目 AppID 和目标环境一致，导入时无网络调用', async () => {
  assert.equal(config.appid, require('../project.config.json').appid);
  const markup = fs.readFileSync(file + '.wxml', 'utf8');
  new vm.Script(compile(markup));
  const { page, sent } = create();
  for (const [, handler] of markup.matchAll(/bindtap="(\w+)"/g)) assert.equal(typeof page[handler], 'function');
  assert.equal(page.data.env, ENV_ID);
  assert.equal(page.data.blocked, '');
  await page.run('mp_orderService');
  assert.deepEqual(sent, []);
  const wrong = create({ appId: 'other' });
  assert.match(wrong.page.data.blocked, /AppID/);
  await wrong.page.checkCart();
  assert.deepEqual(wrong.sent, []);
});

test('微信错误收集可用的调用编号和北京时间，不复制用户数据、原始错误和令牌', async () => {
  const { page, sent, copies } = create({ call({ name }) {
    if (name === 'mp_getCartList') {
      throw new Error('cloud.callFunction:fail errCode: -601034 (callId: 1700000000000-0.1234567) token=secret');
    }
    return { requestID: 'example-req-123', result: { success: true, data: { _openid: 'private', phone: '13800000000' } } };
  } });
  await page.checkCart();
  await page.checkUser();
  assert.deepEqual(sent, [{ env: ENV_ID }, { name: 'mp_getCartList', data: {} }, { name: 'mp_getUserInfo', data: {} }]);
  page.copySummary();
  assert.match(copies[0], /-601034/);
  assert.match(copies[0], /callId 1700000000000-0.1234567/);
  assert.match(copies[0], /北京时间 \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}/);
  assert.match(copies[0], /调用成功/);
  assert.match(copies[0], /requestID example-req-123/);
  assert.doesNotMatch(JSON.stringify([copies, page.data]), /private|secret|token|13800000000|openid/);
});

test('点按防重，关闭后忽略迟到结果，初始化失败不继续调用', async () => {
  let finish;
  const { page, sent } = create({ call: () => new Promise(resolve => { finish = resolve; }) });
  const wait = page.checkCart();
  await page.checkUser();
  await page.checkCart();
  assert.equal(sent.length, 2);
  page.onUnload();
  finish({ result: { success: true, data: [] } });
  await wait;
  assert.equal(page.data.rows.length, 0);
  const failed = create({ init() { throw { errCode: -601034 }; } });
  await failed.page.checkUser();
  assert.equal(failed.sent.length, 1);
  assert.match(failed.page.data.rows[0].label, /初始化/);
  assert.equal(failed.page.data.rows[0].code, '-601034');
});

test('区分函数返回异常、业务错误与成功列表，重测只保留最新一项', async () => {
  const results = [{}, { success: false, errMsg: 'private' }, { success: true, data: [] }];
  const { page } = create({ call: () => ({ result: results.shift() }) });
  for (const expected of ['响应格式不符', '函数已返回业务错误', '调用成功']) {
    await page.checkCart();
    assert.equal(page.data.rows.length, 1);
    assert.equal(page.data.rows[0].label, expected);
  }
});
