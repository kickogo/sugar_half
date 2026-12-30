'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { build, customerPages } = require('../preview/build');
const { createMock } = require('../preview/mock');
const { ENV_ID } = require('../miniprogram/services/cloud');
const { pages } = require('../miniprogram/app.json');
const { goods } = require('../config/goods_data.json');
const { scores_store: scores } = require('../config/scores_store_data.json');

test('浏览器预览只打包顾客页面，不含真实环境、启动脚本和管理页面', () => {
  const html = build();
  assert.equal(new Set(customerPages).size, 21);
  for (const route of pages) {
    const included = html.includes('"miniprogram/' + route + '.js":function');
    assert.equal(included, customerPages.includes(route.split('/')[1]), route);
  }
  assert.equal(html.includes(ENV_ID), false);
  assert.equal(/wx\.cloud\.init|wx-server-sdk|miniprogram\/app\.js|cloudfunctions\/|backend\/postgres/.test(html), false);
  assert.ok(html.includes('data:image/jpeg;base64,'));
  assert.ok(html.includes('data:image/png;base64,'));
});

function checkOfflinePolicy(html) {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0][1], '');
  const hash = createHash('sha256').update(scripts[0][2]).digest('base64');
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const rules = policy.split(/;\s*/);
  for (const rule of ["default-src 'none'", "script-src 'sha256-" + hash + "'",
    'img-src data:', "connect-src 'none'", "form-action 'none'"]) {
    assert.ok(rules.includes(rule), rule);
  }
  assert.equal(/<(?:img|iframe|link)\b[^>]*\b(?:src|href)=["']https?:/i.test(html), false);
  assert.ok(html.includes('sandbox="allow-same-origin"'));
}

for (const [entry, options] of [['index', {}], ['goods', { goods: true }], ['collection', { collection: true }], ['member-code', { memberCode: true }], ['cart', { cart: true }], ['my', { my: true }], ['scores', { coupons: true }]]) {
  test('离线预览从 ' + entry + ' 启动，入口脚本与安全策略一致', () => {
    const html = build(options);
    checkOfflinePolicy(html);
    const assets = JSON.parse(html.match(/\nconst assets=(\{.*\});\n/)[1]);
    assert.equal(assets.customerEntry, entry);
    assert.equal(assets.merchant, false);
    assert.ok(html.includes('"miniprogram/pages/' + entry + '/' + entry + '.js":function'));
  });
}

test('空数据和加载失败不覆盖正常场景，重置后恢复演示数据', () => {
  const mock = createMock({ goods, scores });
  const list = { name: 'mp_getCartList' };
  const [row] = mock(list).result.data;
  const remove = { name: 'mp_syncCart', data: { deleteId: row._id } };
  assert.deepEqual(mock(list, 'empty').result.data, []);
  assert.equal(mock(remove, 'empty').result.code, 'PREVIEW_EMPTY');
  assert.throws(() => mock(remove, 'error'), /模拟加载失败/);
  assert.equal(mock(list).result.data[0]._id, row._id);
  assert.equal(mock(remove).result.success, true);
  assert.deepEqual(mock(list).result.data, []);
  assert.equal(createMock({ goods, scores })(list).result.data.length, 1);
});

test('不匹配的函数、管理操作无法转到真实接口，预览用户没有员工权限', () => {
  const mock = createMock({ goods, scores });
  const data = { action: 'staff.capabilities' };
  assert.equal(mock({ name: 'mp_orderService', data }).result.data.canUseStaffWorkbench, false);
  for (const name of ['orderService', 'getCartList', 'mp_adminRoleService', 'mp_unknown']) {
    assert.throws(() => mock({ name, data }), /未配置模拟接口/);
  }
});
