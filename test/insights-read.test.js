'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createDb } = require('./helpers/club-db');
const { database } = require('../backend/postgres/adapter/mini-pg');
const { actions: { insights } } = require('../backend/club/benefitService/ops-insights');

const now = Date.UTC(2026, 11, 29, 1, 30);
const from = Date.UTC(2026, 11, 28, 16);
const previousFrom = from - 86400000;
const order = (_id, paidAt = now) => ({
  _id, paidAt, status:'PAID', paymentMode:'production', totalPriceCents:800,
  items:[{ goodsId:'cake-id', name:'莓果', quantity:1, unitPriceCents:1000 }],
  club:{balanceUsedCents:100, couponCents:30, discountCents:70},
  _openid:'sensitive-owner', addressSnapshot:{name:'不应返回的收货人'}
});

const read = (db, days = 1) => insights({db,command:db.command,event:{days},now});

test('按上海时间覆盖比较周期和当前首尾边界，忽略测试支付和未来记录', async () => {
  const times = [previousFrom-1,previousFrom,from-1,from,now,now+1];
  const orders = times.map((t,i)=>order('private-order-'+i,t));
  orders.push({...order('test'),paymentMode:'test'}, {...order('old'),paidAt:undefined});
  orders[3].refundStatus='SUCCEEDED';
  const users = times.map((createdAt,i)=>({_id:'private-user-'+i,createdAt,nickName:'隐私昵称'}));
  const db = createDb({orders,users});
  const result = await read(db);
  assert.equal(result.previousFrom,previousFrom);
  assert.equal(result.from,from);
  assert.equal(result.asOf,now);
  assert.equal(result.current.newMembers,2);
  assert.equal(result.previous.newMembers,2);
  assert.equal(result.previous.orderCount,2);
  assert.equal(result.current.paidCount,2);
  assert.equal(result.current.refundCount,1);
  assert.equal(result.current.netCents,900);
  assert.equal(result.current.couponCents,30);
  assert.equal(result.current.discountCents,70);
  assert.deepEqual(result.products,[{name:'莓果',amountCents:1000,quantity:1}]);
  assert.doesNotMatch(JSON.stringify(result),/不应返回|隐私昵称|private-|sensitive-owner|cake-id/);
  assert.deepEqual(db.rows('orders'),orders);
  assert.deepEqual(db.rows('users'),users);
});

test('同毫秒的订单及会员按时间加主键翻页，两期统计不重不漏', async () => {
  const orders = Array.from({length:1012},(_,i)=>order('order-'+i,i<5 ? previousFrom : now)).reverse();
  const users = Array.from({length:1000},(_,i)=>({_id:'user-'+i,createdAt:now})).reverse();
  const result = await read(createDb({orders,users}));
  assert.equal(result.current.newMembers,1000);
  assert.equal(result.current.orderCount,1007);
  assert.equal(result.previous.orderCount,5);
  assert.equal(result.current.netCents,1007*900);
  assert.equal(result.products[0].quantity,1007);
});

test('适配器使用独立只读范围查询，避免携带前页顾客信息重放', async () => {
  const batches = [];
  const id = i => String(i).padStart(5,'0');
  const records = Array.from({length:501},(_,i)=>order(id(i)));
  let page = 0;
  const db = database(['orders','users'],async batch=>{
    batches.push(structuredClone(batch));
    return [batch.ops[0].table === 'mp_users' ? [] : page++ ? records.slice(500) : records];
  });
  const report = await insights({tx:await db.startTransaction(),db,command:db.command,event:{days:1},now});
  assert.equal(report.current.orderCount,501);
  assert.equal(batches.length,3);
  for (const {ops,expected} of batches) {
    assert.equal(ops.length,1);
    assert.equal(ops[0].action,'get');
    assert.equal(ops[0].size,501);
    assert.deepEqual(expected,[]);
    const field=ops[0].table === 'mp_orders' ? 'paidAt' : 'createdAt';
    assert.deepEqual(ops[0].order,[[field,'asc'],['_id','asc']]);
    assert.deepEqual(ops[0].where[1].slice(0,2),[
      ['and',[['gt',field,previousFrom-1]]], ['and',[['lte',field,now]]]
    ]);
  }
  const continuation=batches[2].ops[0].where[1];
  assert.deepEqual(continuation[2],['and',[['eq','paymentMode','production']]]);
  assert.deepEqual(continuation[3],['or',[
    ['and',[['gt','paidAt',now]]],['and',[['eq','paidAt',now],['gt','_id',id(499)]]]
  ]]);
});

test('无效天数不扫描，分页丢失、重复或传输失败不输出部分结果', async () => {
  const records=Array.from({length:501},(_,i)=>order('id-'+i));
  let calls=0;
  const db=database(['orders','users'],async ({ops})=>{
    if(ops[0].table === 'mp_users') return [[]];
    return [calls++ ? [] : records];
  });
  for (const days of [0,2,'7',null]) await assert.rejects(read(db,days),{code:'OPS_INVALID'});
  assert.equal(calls,0);
  await assert.rejects(read(db),{code:'OPS_DATA_INVALID'});
  await assert.rejects(read(createDb({orders:[order('a'),order('a')]})),{code:'OPS_DATA_INVALID'});
  const offline=database(['orders','users'],async ()=>{ throw new Error('内部存储故障'); });
  await assert.rejects(read(offline),error=>error.code === 'OPS_READ_FAILED' && !error.message.includes('内部存储故障'));
});

test('读取量越过限制提示缩短统计周期，不把半份数据当完整报表', async () => {
  let start=0;
  const db=database(['orders','users'],async ({ops})=>{
    if(ops[0].table === 'mp_orders') return [[]];
    const users=Array.from({length:501},(_,i)=>({_id:String(start+i).padStart(6,'0'),createdAt:now}));
    start+=500;
    return [users];
  });
  await assert.rejects(read(db,30),{code:'OPS_REPORT_LIMIT'});
  assert.equal(start,32000);
});
