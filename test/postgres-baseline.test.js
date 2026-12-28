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

test('只读购物车与用户查询通过本地 RPC 替身，按用户隔离', async () => {
  for (const [name, table] of [['getCartList', 'mp_cart'], ['getUserInfo', 'mp_users']]) {
    const load = loadBundle(name);
    const batches = [];
    load('mini-pg.js').transport = () => async batch => { batches.push(batch); return [[]]; };
    const result = await load('index.js').main({});
    assert.equal(result.success, true);
    assert.equal(batches.length, 1);
    const [op] = batches[0].ops;
    assert.equal(op.action, 'get');
    assert.equal(op.table, table);
    assert.deepEqual(JSON.parse(JSON.stringify(op.where)), ['and', [['eq', '_openid', 'sample']]]);
  }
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
