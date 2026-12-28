'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const { callCloud } = require('../miniprogram/services/cloud');
const catalog = require('../miniprogram/services/catalog');
const benefits = require('../miniprogram/services/benefits');
const orders = require('../miniprogram/services/orders');
const root = path.resolve(__dirname, '../miniprogram');
const names = [
  'getCartList', 'getRecommendGoods', 'syncCart', 'orderService', 'getGoodsDetail',
  'getGoodsList', 'benefitService', 'getUserInfo', 'accountService', 'addressService',
  'adminRoleService', 'catalogAdminService', 'publicContentService', 'storeConfigService'
];

test('小程序启动时初始化指定的 CloudBase 环境', () => {
  const file = path.join(root, 'app.js');
  const calls = [];
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    wx: { cloud: { init(options) { calls.push({ ...options }); } } },
    require: createRequire(file),
    App(app) { app.onLaunch(); }
  });
  assert.deepEqual(calls, [{ env: 'to-sweet-lmz01-d3g25b224a33bd198', traceUser: true }]);
});

test('客户端 14 个函数使用统一前缀，保持原始请求和返回内容', async () => {
  const calls = [];
  const result = { result: { success: true, data: [] } };
  const client = { cloud: { callFunction(request) { calls.push(request); return Promise.resolve(result); } } };
  const data = { action: 'test' };
  for (const name of names) assert.equal(await callCloud(client, name, data), result);
  assert.deepEqual(calls, names.map(name => ({ name: 'mp_' + name, data })));
  await assert.rejects(callCloud(client, 'mp_orderService', {}), /未登记/);
  await assert.rejects(callCloud(client, 'adminAccount', {}), /未登记/);
  assert.equal(calls.length, names.length);
});

test('页面和服务没有绕过统一云调用入口或指向旧环境', () => {
  const used = new Set();
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.js') || file === path.join('services', 'cloud.js')) continue;
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(source, /\.cloud\.callFunction\s*\(|cloud1-d7gxxh0mz559ebcb3/, file);
    for (const match of source.matchAll(/\bcallCloud\(\w+,\s*'(\w+)'/g)) used.add(match[1]);
  }
  assert.deepEqual(used, new Set(names));
});

test('微信权限错误原样传递，订单和积分兑换不自动重试', async () => {
  const calls = [];
  const error = Object.assign(new Error('没有权限'), { errCode: -601034 });
  const client = { cloud: { callFunction(request) {
    calls.push(request);
    return Promise.reject(error);
  } } };
  const intent = { requestId: 'order-1', cartItemIds: ['item-1'] };
  await assert.rejects(orders.create(intent, client), reason => reason === error);
  await assert.rejects(benefits.redeem('cake', 'gift-1', client), reason => reason === error);
  assert.deepEqual(calls, [
    { name: 'mp_orderService', data: { action: 'create', ...intent } },
    { name: 'mp_benefitService', data: { action: 'redeem', scoreItemId: 'cake', requestId: 'gift-1' } }
  ]);
});

test('列表保留各自的游标与分页参数，微信同步异常也能进入页面错误处理', async () => {
  const client = { cloud: { callFunction: request => Promise.resolve(request) } };
  const query = { category: 'birthday', keyword: '草莓', cursor: 'next' };
  assert.deepEqual(await catalog.list(query, client), { name: 'mp_getGoodsList', data: { ...query, pageSize: 20 } });
  assert.deepEqual(await orders.list(null, client), {
    name: 'mp_orderService', data: { action: 'list', cursor: null, pageSize: 10 }
  });
  assert.deepEqual(await benefits.listStore('next', client), {
    name: 'mp_benefitService', data: { action: 'listStore', cursor: 'next', pageSize: 20 }
  });
  client.cloud.callFunction = () => { throw new Error('init failed'); };
  await assert.rejects(benefits.balance(client), /init failed/);
  await assert.rejects(benefits.balance({}), /不支持云开发/);
});
