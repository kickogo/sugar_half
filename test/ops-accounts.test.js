'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createDb } = require('./helpers/club-db');
const { database } = require('../backend/postgres/adapter/mini-pg');
const bundle = require('../scripts/build-club').assemble().get('mp_benefitService');

// 按实际部署路径加载增量模块，直接验证共用事务内的业务动作。
const cache = new Map();
function load(name) {
  if (!name.startsWith('.')) return require(name);
  if (cache.has(name)) return cache.get(name);
  const filename = name.slice(2) + '.js';
  const module = {exports:{}};
  vm.compileFunction(bundle.get(filename), ['module','exports','require'], {filename})(module,module.exports,load);
  cache.set(name,module.exports);
  return module.exports;
}
const { inventory, actions:stockActions } = load('./ops-stock');
const actions = { ...load('./ops-members').actions, ...stockActions };
const { CATALOG } = load('./catalog');
const now = Date.UTC(2026,11,29);
const YEAR = 365 * 86400000;
const user = { _id:'u1', _openid:'private-owner', nickName:'小甜', growth:31, scores:100, balanceCents:250 };
const item = { ...CATALOG[2], stock:7, status:1, redeemCount:9 };
function fixture(seed = {}) {
  const db = createDb({users:[user],scores_store:[item],...seed});
  async function run(action, event = {}) {
    const tx = await db.startTransaction();
    try {
      const data = await actions[action]({
        tx, command:db.command, event:{requestId:'request-0001',...event}, now, operatorHash:'operator-hash'
      });
      await tx.commit();
      return data;
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }
  return {db,run};
}

test('会员列表按稳定编号翻页，按昵称精确查找，拒绝错误参数', async () => {
  const users = Array.from({length:22},(_,i) => ({
    ...user, _id:'u'+(101+i), _openid:'private-'+i, nickName:i===0 ? '小甜' : '小甜点'
  }));
  const {run} = fixture({users});
  const first = await run('members');
  assert.equal(first.items.length,20);
  assert.equal(first.hasMore,true);
  const last = await run('members',{cursor:first.nextCursor});
  assert.equal(last.hasMore,false);
  assert.equal(last.nextCursor,null);
  assert.deepEqual([...first.items,...last.items].map(row=>row.id),users.map(row=>row._id));
  const exact = await run('members',{query:' 小甜 '});
  assert.deepEqual(exact.items,[first.items[0]]);
  assert.equal(first.items[0].level,2);
  assert.equal(first.items[0].memberStatus,'NONE');
  assert.doesNotMatch(JSON.stringify(first),/private-|_openid/);
  for (const query of [[],{},'a'.repeat(25),'a\nb']) {
    await assert.rejects(run('members',{query}),{code:'OPS_INVALID'});
  }
  for (const cursor of [true,{},'not-a-cursor',first.nextCursor+'?']) {
    await assert.rejects(run('members',{cursor}),{code:'OPS_INVALID_CURSOR'});
  }
});

test('会员详情只显示本人近十条流水的公开字段，拒绝重复账户', async () => {
  const rows = Array.from({length:12},(_,i) => ({
    _id:'log'+i, _openid:user._openid, createdAt:now+i, title:'消费赠分', scoresChange:i, reason:'内部备注'
  }));
  rows.push({...rows[0],_id:'other',_openid:'other',title:'其他用户',createdAt:now+20});
  const {db,run} = fixture({scores_log:rows});
  const profile = await run('member',{id:'u1'});
  assert.deepEqual(profile.logs.map(x=>x.scoresChange),[11,10,9,8,7,6,5,4,3,2]);
  assert.doesNotMatch(JSON.stringify(profile),/_openid|private-owner|其他用户|内部备注/);
  await assert.rejects(run('member',{id:'no-such-member'}),{code:'OPS_NOT_FOUND'});
  db.rows('users').push({...user,_id:'u2'});
  await assert.rejects(run('adjust',{id:'u1',version:profile.version,delta:5}),{code:'CLUB_DUPLICATE'});
  assert.equal(db.rows('users')[0].scores,100);
});

test('调分按顾客相同口径结转到期、先扣近期批次，旧版本不会覆盖最新余额', async () => {
  const {db,run} = fixture({users:[{...user,scoreLots:[
    {amount:10,expiresAt:now+20},{amount:20,expiresAt:now},{amount:15,expiresAt:now+10}
  ]}]});
  const [summary] = (await run('members')).items;
  assert.equal(summary.scores,80);
  assert.equal(db.rows('users')[0].scores,100);
  assert.equal((await run('member',{id:'u1'})).version,summary.version);
  const request = {id:'u1',delta:-18,version:summary.version};
  await run('adjust',request);
  const row = db.rows('users')[0];
  assert.equal(row.scores,62);
  assert.equal(row.growth,31);
  assert.deepEqual(row.scoreLots,[{amount:7,expiresAt:now+20}]);
  assert.deepEqual(db.rows('scores_log').map(log=>[log.type,log.scoresChange]),[['expire',-20],['adjust',-18]]);
  await assert.rejects(run('adjust',request),{code:'OPS_CONFLICT'});
  assert.equal(db.rows('scores_log').length,2);
});

test('补发先抵欠分，余额增加部分才获得一年有效期，操作员和调整量可追溯', async () => {
  const {run,db} = fixture({users:[{...user,scores:0,pointsDebt:30}]});
  const {id,version} = await run('member',{id:'u1'});
  await run('adjust',{id,version,delta:40});
  const row = db.rows('users')[0];
  assert.equal(row.scoreDebt,0);
  assert.equal(row.scores,10);
  assert.deepEqual(row.scoreLots,[{amount:10,expiresAt:now+YEAR}]);
  const log = db.rows('scores_log')[0];
  assert.equal(log.scoresChange,10);
  assert.equal(log.adjustmentDelta,40);
  assert.equal(log.operatorHash,'operator-hash');
  assert.equal(log.requestId,'request-0001');
});

test('调分越界、余额不足和过期后再提交均不入账', async () => {
  const {run,db} = fixture();
  const {id,version} = await run('member',{id:'u1'});
  for (const delta of [0,1.5,1000001,-1000001,Infinity,'1',null]) {
    await assert.rejects(run('adjust',{id,version,delta}),{code:'OPS_INVALID'});
  }
  await assert.rejects(run('adjust',{id,version,delta:-101}),{code:'OPS_INSUFFICIENT'});
  db.rows('users')[0].scoreLots = [{amount:90,expiresAt:now}];
  await assert.rejects(run('adjust',{id,version,delta:10}),{code:'OPS_CONFLICT'});
  assert.equal(db.rows('scores_log').length,0);
  assert.equal(db.rows('users')[0].scores,100);
});

test('暂停保留资产并停用调分，恢复原等级，拒绝旧表单及已过期账户', async () => {
  const {run,db} = fixture();
  const {id,version} = await run('member',{id:'u1'});
  await run('status',{id,version,memberStatus:'SUSPENDED'});
  const suspended = await run('member',{id});
  assert.equal(suspended.level,1);
  assert.equal(suspended.scores,100);
  assert.equal(suspended.balanceCents,250);
  await assert.rejects(run('adjust',{id,version:suspended.version,delta:1}),{code:'OPS_INACTIVE'});
  await assert.rejects(run('status',{id,version,memberStatus:'ACTIVE'}),{code:'OPS_CONFLICT'});
  await run('status',{id,version:suspended.version,memberStatus:'ACTIVE'});
  const current = await run('member',{id});
  assert.equal(current.level,2);
  assert.notEqual(current.version,version);
  db.rows('users')[0].memberStatus = 'EXPIRED';
  const expired = await run('member',{id});
  await assert.rejects(run('status',{id,version:expired.version,memberStatus:'ACTIVE'}),{code:'OPS_INVALID'});
});

test('七档目录可单独初始化，保留旧商品，支持上架、售罄、下架', async () => {
  const legacy = {_id:'scores_001',stock:21};
  const {run,db} = fixture({scores_store:[legacy]});
  const {items} = await run('stock');
  assert.equal(items.length,7);
  assert.ok(items.every(row=>!row.configured && !row.status && !row.stock));
  const request = {id:items[2].id,version:items[2].version,status:1,stock:8};
  await run('saveStock', request);
  assert.equal(inventory(db.rows('scores_store')[1],now).stock,8);
  assert.deepEqual(db.rows('scores_store')[0],legacy);
  await assert.rejects(run('saveStock',request),{code:'OPS_CONFLICT'});
  const updated = (await run('stock')).items[2];
  assert.ok(updated.configured);
  await run('saveStock',{...request,version:updated.version,stock:0});
  assert.equal(inventory(db.rows('scores_store')[1],now).stock,0);
  await run('saveStock',{...request,version:(await run('stock')).items[2].version,status:0});
  assert.equal(inventory(db.rows('scores_store')[1],now),null);
});

test('顾客抢先兑换后旧库存变动被拒绝，刷新后补货不重置兑换数量', async () => {
  const {run,db} = fixture();
  const {id,version} = (await run('stock')).items[2];
  Object.assign(db.rows('scores_store')[0],{stock:6,redeemCount:10});
  await assert.rejects(run('saveStock',{id,version,stock:12,status:1}),{code:'OPS_CONFLICT'});
  assert.equal(db.rows('scores_store')[0].stock,6);
  await run('saveStock',{id,version:(await run('stock')).items[2].version,stock:12,status:1});
  assert.equal(db.rows('scores_store')[0].stock,12);
  assert.equal(db.rows('scores_store')[0].redeemCount,10);
});

test('同一版本并发提交仅一次生效，调分流水和库存不叠写', async () => {
  const {db,run} = fixture();
  const {id,version} = await run('member',{id:'u1'});
  const results = await Promise.allSettled([1,2].map(i =>
    run('adjust',{id,version,delta:5,requestId:'adjust-'+i})));
  assert.equal(results.filter(row=>row.status === 'fulfilled').length,1);
  assert.equal(db.rows('users')[0].scores,105);
  assert.equal(db.rows('scores_log').length,1);
  const product = (await run('stock')).items[2];
  const changes = await Promise.allSettled([8,9].map(stock =>
    run('saveStock',{id:product.id,version:product.version,stock,status:1})));
  assert.equal(changes.filter(row=>row.status === 'fulfilled').length,1);
  assert.equal(db.rows('scores_store')[0].opsRevision,1);
});

test('调分日志写入失败时账户余额、批次及版本一同回滚', async () => {
  const {db,run} = fixture();
  const {id,version} = await run('member',{id:'u1'});
  const start = db.startTransaction;
  db.startTransaction = async () => {
    const tx = await start();
    const original = tx.collection;
    tx.collection = name => name === 'scores_log'
      ? { add:async () => {throw new Error('log write failure');} }
      : original(name);
    return tx;
  };
  await assert.rejects(run('adjust',{id,version,delta:30}),/log write failure/);
  assert.deepEqual(db.rows('users')[0],user);
  assert.equal(db.rows('scores_log').length,0);
});

test('拒绝非法库存、错误商品、过期上架和与目录不符的记录', async () => {
  const {run,db} = fixture();
  const {id,version} = (await run('stock')).items[2];
  for (const patch of [{stock:-1},{stock:1.1},{stock:'5'},{stock:Infinity},{id:'scores_001'},{status:true}]) {
    await assert.rejects(run('saveStock',{id,version,status:1,stock:2,...patch}),{code:'OPS_INVALID'});
  }
  db.rows('scores_store')[0].expireTime = now;
  await assert.rejects(run('saveStock',{id,version:(await run('stock')).items[2].version,status:1,stock:5}),
    {code:'OPS_EXPIRED'});
  db.rows('scores_store')[0].requiredScores = 1;
  await assert.rejects(run('stock'),{code:'OPS_DATA_INVALID'});
  assert.equal(db.rows('scores_store')[0].stock,7);
});

test('真实 PG 适配器读取未筛选列表不生成空谓词，库存仅按七档 ID 查询',async () => {
  const db = database(['users','scores_store'],async ({ops}) => {
    assert.equal(ops[0].table,'mp_users');
    assert.equal(ops[0].size,21);
    assert.ok(!Object.hasOwn(ops[0],'where'));
    if (ops.length === 1) return [[user]];
    assert.deepEqual(ops[1].where,['and',[['in','_id',CATALOG.map(row=>row._id)]]]);
    return [[user],[item]];
  });
  const tx = await db.startTransaction();
  const context = {tx,command:db.command,event:{},now};
  assert.equal((await actions.members(context)).items[0].id,'u1');
  assert.equal((await actions.stock(context)).items[2].stock,7);
  await tx.rollback();
});
