'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { isBuiltin } = require('node:module');
const { assemble, checkImports, verify } = require('../scripts/build-postgres-functions');
const pg = require('../backend/postgres/adapter/mini-pg');
const policy = require('../backend/postgres/adapter/mini-cloud');
const baseline = require('../backend/postgres/baseline.json');
const { ENV_ID } = require('../miniprogram/services/cloud');

const bundles = assemble();
const identity = { ENV: ENV_ID, APPID: policy.appId, OPENID: 'sample' };

// 仅解析该包内部模块。微信上下文和 RPC 传输均使用本地替身。
function loadBundle(name, caller = identity) {
  const files = bundles.get('mp_' + name);
  const cache = new Map();
  const sdk = { init() {}, getWXContext: () => caller, getTempFileURL: options => options };
  const context = vm.createContext({ process: { env: {} }, console, Buffer, URL, setTimeout, clearTimeout });
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    assert.ok(files.has(file), name + '/' + file);
    const mod = { exports: {} };
    cache.set(file, mod);
    const localRequire = request => {
      if (request === 'wx-server-sdk') return sdk;
      if (isBuiltin(request)) return require(request);
      const target = path.posix.join(path.posix.dirname(file), request);
      return load(files.has(target) ? target : target + '.js');
    };
    vm.compileFunction(files.get(file), ['require', 'module', 'exports'], {
      parsingContext: context, filename: name + '/' + file
    })(localRequire, mod, mod.exports);
    return mod.exports;
  }
  return load;
}

test('14 个独立包与小程序环境及所有集合一一对应', () => {
  assert.equal(bundles.size, 14);
  assert.equal(baseline.environment, ENV_ID);
  assert.equal(policy.env, ENV_ID);
  assert.equal(policy.appId, require('../project.config.json').appid);
  assert.deepEqual([...bundles.keys()].sort(), policy.functions.map(name => 'mp_' + name).sort());
  const config = path.join(__dirname, '../config');
  const names = fs.readdirSync(config).filter(file => file.endsWith('.schema.json'))
    .map(file => require(path.join(config, file)).collectionName);
  const sql = fs.readFileSync(path.join(__dirname, '../backend/postgres/sql/public.sugar_half_rpc_v1.sql'), 'utf8');
  assert.equal(names.length, 24);
  assert.deepEqual(new Set(sql.match(/'mp_[a-z_]+'/g)), new Set(names.map(name => "'mp_" + name + "'")));
  for (const name of policy.functions) {
    const load = loadBundle(name);
    assert.equal(typeof load('index.js').main, 'function');
    const db = load('mini-sdk.js').database();
    for (const table of names) assert.equal(typeof db.collection(table).get, 'function');
    assert.throws(() => db.collection('catalog_public'), /Invalid table/);
  }
});

test('每个入口在业务逻辑执行前核对微信上下文', async () => {
  for (const name of policy.functions) {
    const handler = loadBundle(name, { ...identity, APPID: 'unrelated' })('index.js').main;
    await assert.rejects(handler({}), /Unexpected mini program/);
  }
});

test('保留账号头像与公示资料两个文件范围，其余函数默认不允许取临时链接', () => {
  const file = folder => 'cloud://' + policy.env + '.' + policy.bucket + '/' + folder + '/a.jpg';
  for (const name of policy.functions) {
    const sdk = loadBundle(name)('mini-sdk.js');
    for (const folder of ['avatars', 'content', 'product-images']) {
      const run = () => sdk.getTempFileURL({ fileList: [file(folder)] });
      if ((name === 'accountService' && folder === 'avatars') ||
          (name === 'publicContentService' && folder === 'content')) {
        assert.equal(run().fileList[0], file(folder));
      } else assert.throws(run, /File outside/);
    }
  }
});

// 用服务实际发出的函数名选择部署快照。只替换微信传输和 PG 请求，不替换业务入口或身份校验。
function offlineClient(rows = {}, caller = identity) {
  const requests = [];
  const operations = [];
  const cloud = {
    async callFunction({ name, data }) {
      requests.push(name);
      assert.ok(bundles.has(name), name);
      const load = loadBundle(name.slice(3), caller);
      load('mini-pg.js').transport = () => async batch => batch.ops.map(op => {
        operations.push(structuredClone(op));
        if (op.action === 'add' && op.table === 'mp_cart' && rows.mp_cart) {
          rows.mp_cart.push({ _id: op.id, ...structuredClone(op.body) });
          return 1;
        }
        if (op.action !== 'get') throw new Error('未模拟的操作');
        return structuredClone(rows[op.table] || []);
      });
      // 模拟传输时丢弃 undefined，以及微信运行时附带的字段。
      const event = JSON.parse(JSON.stringify({ ...data, userInfo: {}, tcbContext: {} }));
      const result = await load('index.js').main(event);
      return { result: JSON.parse(JSON.stringify(result)) };
    }
  };
  return { cloud, requests, operations };
}

const cart = require('../miniprogram/services/cart');
const benefits = require('../miniprogram/services/benefits');
const catalog = require('../miniprogram/services/catalog');

test('工单两个入口经小程序服务按当前身份查询，空用户返回零积分', async () => {
  const client = offlineClient();
  assert.deepEqual(await cart.loadItems(client), []);
  const { result } = await benefits.balance(client);
  assert.equal(result.success, true);
  assert.equal(result.data.scores, 0);
  assert.deepEqual(client.requests, ['mp_getCartList', 'mp_getUserInfo']);
  assert.deepEqual(client.operations.map(op => op.table), ['mp_cart', 'mp_users']);
  for (const op of client.operations) {
    assert.equal(op.action, 'get');
    assert.deepEqual(op.where, ['and', [['eq', '_openid', identity.OPENID]]]);
  }
});

test('工单两个入口在微信上下文异常时均不进入 PG 查询', async () => {
  for (const invalid of [{ ENV: 'other' }, { OPENID: '' }, { APPID: '' }, { FROM_APPID: 'other' }]) {
    const client = offlineClient({}, { ...identity, ...invalid });
    await assert.rejects(cart.loadItems(client), /Unexpected mini program identity or environment/);
    await assert.rejects(benefits.balance(client), /Unexpected mini program identity or environment/);
    assert.deepEqual(client.requests, ['mp_getCartList', 'mp_getUserInfo']);
    assert.deepEqual(client.operations, []);
  }
});

function sampleGoods() {
  const option = { name: '标准', priceDeltaCents: 0 };
  const specConfig = {
    size: [option], filling: ['草莓'], card: ['无'], candle: ['无'], mention: ['无'],
    packaging: [option], cream: [option]
  };
  return { _id: 'cake', name: '蛋糕', status: 1, priceCents: 25800, specConfig };
}

test('推荐、列表、详情、购物车与积分使用同一组模拟行和真实数据映射', async () => {
  const client = offlineClient({
    mp_goods: [sampleGoods()],
    mp_cart: [{ _id: 'line', _openid: identity.OPENID, goodsId: 'cake', name: '蛋糕', priceCents: 24800, quantity: 2 }],
    mp_users: [{ _id: 'customer', _openid: identity.OPENID, scores: 120 }]
  });
  const [recommended] = await cart.loadRecommendations(client);
  const list = await catalog.list({ keyword: '' }, client);
  const detail = await catalog.detail('cake', client);
  assert.equal(list.result.success, true);
  assert.equal(detail.result.success, true);
  for (const item of [recommended, list.result.data.items[0], detail.result.data.product]) {
    assert.equal(item.goodsId, 'cake');
    assert.equal(item.priceCents, 25800);
    assert.equal(item.specConfig.filling[0], '草莓');
  }
  const items = await cart.loadItems(client);
  assert.equal(items[0]._id, 'line');
  assert.equal(items[0].currentBasePriceCents, 25800);
  assert.equal(cart.subtotalCents(items), 49600);
  assert.equal((await benefits.balance(client)).result.data.scores, 120);
  assert.deepEqual(client.requests, [
    'mp_getRecommendGoods', 'mp_getGoodsList', 'mp_getGoodsDetail', 'mp_getCartList', 'mp_getUserInfo'
  ]);
});

test('顾客服务正确处理无资料、无地址、空商品兑换、空订单和未发布须知', async () => {
  const client = offlineClient();
  const profile = await require('../miniprogram/services/account').getProfile({ client });
  assert.equal(profile.scores, 0);
  assert.equal(profile.memberStatus, 'NONE');
  assert.deepEqual(await require('../miniprogram/services/address').list({ client }), []);
  const store = await benefits.listStore(null, client);
  assert.deepEqual(store.result.data, { items: [], hasMore: false, nextCursor: null });
  const orders = await require('../miniprogram/services/orders').list(null, client);
  assert.deepEqual(orders.result.data, { orders: [], hasMore: false, nextCursor: null });
  assert.deepEqual(await require('../miniprogram/services/public-content').notice({ client }), { notice: null });
  assert.deepEqual(client.requests, [
    'mp_accountService', 'mp_addressService', 'mp_benefitService', 'mp_orderService', 'mp_publicContentService'
  ]);
  assert.deepEqual(client.operations.map(op => op.table), [
    'mp_users', 'mp_addresses', 'mp_scores_store', 'mp_orders', 'mp_notices'
  ]);
});

test('加购和读回仅操作内存行，用户和价格由部署入口确定', async () => {
  const client = offlineClient({ mp_goods: [sampleGoods()], mp_cart: [] });
  const spec = { size: '标准', filling: '草莓', card: '无', candle: '无', mention: '无', packaging: '标准', cream: '标准' };
  const result = await cart.sync({ items: [{ goodsId: 'cake', quantity: 2, spec, priceCents: 1 }] }, client);
  const [row] = await cart.loadItems(client);
  assert.ok(result.data.cartItemId);
  assert.equal(row._id, result.data.cartItemId);
  assert.deepEqual(row.specData, spec);
  assert.equal(cart.subtotalCents([row]), 51600);
  const writes = client.operations.filter(op => op.action !== 'get');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body._openid, identity.OPENID);
  assert.deepEqual(client.requests, ['mp_syncCart', 'mp_getCartList']);
});

test('购物车无效请求在查库前停止，不属于当前用户的记录只查不删', async () => {
  const client = offlineClient();
  await assert.rejects(cart.sync({ items: [] }, client), { code: 'INVALID_ARGUMENT' });
  assert.deepEqual(client.operations, []);
  await assert.rejects(cart.sync({ deleteId: 'absent' }, client), { code: 'FORBIDDEN' });
  assert.deepEqual(client.requests, ['mp_syncCart', 'mp_syncCart']);
  assert.equal(client.operations.length, 1);
  const [op] = client.operations;
  assert.equal(op.table, 'mp_cart');
  assert.equal(op.action, 'get');
  assert.deepEqual(op.where, ['and', [['eq', '_id', 'absent'], ['eq', '_openid', identity.OPENID]]]);
});

test('门店、管理员和商品管理服务区分顾客、管理员与超级管理员', async t => {
  // 这三个服务使用微信全局对象，不接收 client 参数。
  const previous = global.wx;
  t.after(() => { if (previous === undefined) delete global.wx; else global.wx = previous; });
  const store = require('../miniprogram/services/store-config');
  const people = require('../miniprogram/services/admin-role');
  const products = require('../miniprogram/services/catalog-admin');
  const customer = offlineClient();
  global.wx = customer;
  assert.equal((await store.getPublic()).version, 0);
  await assert.rejects(store.getAdmin(), { code: 'FORBIDDEN' });
  await assert.rejects(people.listAdmins(), { code: 'FORBIDDEN' });
  await assert.rejects(products.list(), { code: 'STAFF_FORBIDDEN' });
  assert.deepEqual(customer.operations.map(op => op.table), ['mp_store_configs', 'mp_roles', 'mp_roles', 'mp_roles']);

  const admin = offlineClient({
    mp_roles: [{ _id: 'admin-1', _openid: identity.OPENID, role: 'admin', displayName: '示例', version: 1 }]
  });
  global.wx = admin;
  assert.equal((await store.getAdmin()).version, 0);
  await assert.rejects(people.listAdmins(), { code: 'FORBIDDEN' });
  assert.deepEqual((await products.list()).items, []);
  assert.deepEqual(admin.requests, ['mp_storeConfigService', 'mp_adminRoleService', 'mp_catalogAdminService']);

  global.wx = offlineClient({
    mp_roles: [{ _id: 'owner', _openid: identity.OPENID, role: 'super_admin', version: 1 }]
  });
  const [owner] = (await people.listAdmins()).admins;
  assert.equal(owner.isCurrent, true);
  assert.equal(owner.role, 'super_admin');
  assert.equal((await store.getAdmin()).version, 0);
  assert.deepEqual((await products.list()).items, []);
});

test('事务预览与提交保持相同的行 ID 和操作，回滚不提交', async () => {
  const sent = [];
  const db = pg.database(['cart'], async batch => {
    sent.push(structuredClone(batch));
    return batch.ops.map(() => 1);
  });
  const tx = await db.startTransaction();
  await tx.collection('cart').add({ data: { _id: 'a', quantity: 1 } });
  await tx.collection('cart').doc('a').update({ data: { quantity: db.command.inc(1) } });
  await tx.commit();
  assert.deepEqual(sent.map(b => b.preview), [true, true, false]);
  assert.deepEqual(sent[2].expected, [1, 1]);
  assert.deepEqual(sent[1].ops, sent[2].ops);
  assert.deepEqual(sent[2].ops[0], { table: 'mp_cart', action: 'add', id: 'a', body: { quantity: 1 } });
  assert.deepEqual(sent[2].ops[1].inc, { quantity: 1 });
  const next = await db.startTransaction();
  await next.collection('cart').doc('a').remove();
  await next.rollback();
  assert.equal(sent.length, 4);
  assert.equal(sent[3].preview, true);
});

test('线上账号、商品图片和详情入口的特有校验均保留', async () => {
  const account = loadBundle('accountService')('core.js');
  const update = account.normalizeProfileUpdate({ userInfo: { nickName: 'ignored' }, nickName: 'Tosweet' });
  assert.equal(update.nickName, 'Tosweet');
  assert.equal(Object.hasOwn(update, 'userInfo'), false);
  const catalog = loadBundle('catalogAdminService')('core.js');
  const photo = 'cloud://' + ENV_ID + '.' + policy.bucket + '/product-images/cake.jpg';
  assert.equal(catalog.parseCloudFileId(photo, ENV_ID), photo);
  assert.throws(() => catalog.parseCloudFileId(photo.replace(policy.bucket, 'another'), ENV_ID), { code: 'INVALID_IMAGE' });
  const load = loadBundle('getGoodsDetail');
  let lookedUp = false;
  load('mini-pg.js').transport = () => async () => { lookedUp = true; return [[]]; };
  await load('index.js').main({ goodsId: 'cake-1', userInfo: {}, tcbContext: {} });
  assert.equal(lookedUp, true);
});

test('离线检查能发现文件偏离和打包缺失，RPC 默认关闭', async () => {
  assert.throws(() => verify('file', 'changed', 'wrong'), /不一致/);
  const files = new Map(bundles.get('mp_orderService'));
  files.delete('payment/test-adapter.js');
  assert.throws(() => checkImports('mp_orderService', files), /缺少依赖/);
  const rpc = loadBundle('getCartList')('mini-pg.js');
  await assert.rejects(rpc.transport(ENV_ID)({}), /RPC disabled/);
});

test('PostgreSQL catalog accepts add-on fields and keeps image isolation', () => {
  const catalog = loadBundle('catalogAdminService')('core.js');
  const imageUrl = 'cloud://' + ENV_ID + '.' + policy.bucket + '/product-images/cake.jpg';
  const legacy = { name: 'Cake', priceCents: 1000, imageUrl, detailImageUrls: [], category: 'cake',
    desc: '', isRecommend: false, specConfig: sampleGoods().specConfig };
  const normalize = product => catalog.normalizeProduct(product, { envId: ENV_ID });
  const product = { ...legacy, addonEnabled: true, addonPriceCents: 300 };
  const saved = catalog.normalizeStoredProduct(normalize(product));
  assert.equal(saved.addonEnabled, true);
  assert.equal(saved.addonPriceCents, 300);
  assert.equal(normalize(legacy).addonEnabled, false);
  assert.equal(normalize({ ...legacy, addonEnabled: false, addonPriceCents: null }).addonPriceCents, null);
  assert.throws(() => normalize({ ...legacy, addonEnabled: true }), { code: 'INVALID_PRODUCT' });
  for (const addonPriceCents of [null, -1, 1000, 0.5]) {
    assert.throws(() => normalize({ ...product, addonPriceCents }), { code: 'INVALID_PRICE' });
  }
  assert.throws(() => normalize({ ...product, imageUrl: imageUrl.replace(policy.bucket, 'h5') }), { code: 'INVALID_IMAGE' });
});
