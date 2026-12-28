'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getMember, changePoints, quote } = require('../backend/club/club-common');
const { TIERS } = require('../miniprogram/utils/tiers');
const { createDb } = require('./helpers/club-db');

const year = 365 * 86400000;
const user = { _openid:'owner', _id:'one', scores:0, balanceCents:0 };
const account = extra => createDb({users:[{...user,...extra}]});
async function apply(db, now, type, delta, orderId) {
  const tx = await db.startTransaction();
  const member = await getMember(tx, user._openid, now, true);
  if (type) await changePoints(tx, member, {type,delta,now,title:type,orderId});
  await tx.commit();
  return member;
}

test('会员等级、折扣和赠分与五档展示一致，等级按累计成长值判定', async () => {
  const growthValues = [0,30,60,100,200];
  const rates = [1,1.2,1.3,1.5,2];
  for (const [i,growth] of growthValues.entries()) {
    const member = await getMember(account({growth}), 'owner', 100);
    assert.equal(member.level,i+1);
    assert.equal(TIERS[i].threshold, growth);
    const price = quote(member, 10000, 0, null, false);
    const discount = [100,96,95,92,88][i];
    assert.equal(price.totalPriceCents, discount * 100);
    assert.equal(price.earnedScores, Math.floor(discount * rates[i]));
    assert.equal(TIERS[i].rateText, rates[i] + ' 倍积分');
    assert.equal(TIERS[i].discountText, i ? discount / 10 + ' 折' : '日常价');
    if (i) assert.equal((await getMember(account({growth:growth-1}), 'owner', 100)).level, i);
  }
});

test('折后商品金额判断满减，配送费不打折，余额抵扣保留微信支付一分', () => {
  const member = {level:2,balanceCents:20000};
  const ticket = {clubVersion:1,itemSnapshot:{kind:'coupon',faceValue:59.9,minSpendCents:19900}};
  assert.throws(() => quote(member,20000,1200,ticket,true), {code:'CLUB_COUPON_UNAVAILABLE'});
  const price = quote(member,21000,1200,ticket,true);
  assert.equal(price.balanceUsedCents,15369);
  assert.equal(price.totalPriceCents,1);
  assert.equal(price.earnedScores,0);
  assert.equal(price.earnedGrowth,0);
  assert.equal(quote({level:3}, 1010, 0, null, false).totalPriceCents,960);
  assert.throws(() => quote(member,Number.MAX_SAFE_INTEGER,0,null,false), {code:'CLUB_DATA_INVALID'});
});

test('历史积分保留，消费批次先到期先扣，读取不写入，到期只结转一次', async () => {
  const db = account({scores:20});
  await apply(db,1,'award',13,'a');
  await apply(db,2,'award',17,'b');
  await assert.rejects(apply(db,3,'redeem',14),{code:'CLUB_DATA_INVALID'});
  const used = await apply(db,3,'redeem',-14);
  assert.deepEqual(used.scoreLots,[{amount:16,expiresAt:year+2}]);
  assert.equal((await getMember(db,'owner',year+2)).scores,20);
  assert.equal(db.rows('users')[0].scores,36);
  await apply(db,year+2);
  await apply(db,year+3);
  assert.deepEqual(db.rows('scores_log').map(row=>row.scoresChange),[13,17,-14,-16]);
  assert.equal(db.rows('users')[0].scores,20);
});

test('并行退款按订单解冻，跳过过期批次并先抵欠分，再恢复原有效期', async () => {
  const db = account({scores:3});
  await apply(db,1,'award',12,'a');
  await apply(db,5,'award',12,'b');
  await apply(db,6,'freeze',-20,'a');
  await apply(db,7,'freeze',-7,'b');
  await apply(db,8,'refund',-5,'b');
  const member = await apply(db,year+2,'unfreeze',20,'a');
  assert.equal(member.scoreDebt,0);
  assert.deepEqual(member.frozenLots,[]);
  assert.deepEqual(member.scoreLots,[{amount:3,expiresAt:year+5}]);
  assert.equal(member.scores,3);
  await assert.rejects(apply(db,year+3,'unfreeze',20,'a'),{code:'CLUB_DATA_INVALID'});
  assert.equal(db.rows('users')[0].scores,3);
});

test('兼容旧欠分字段，补扣后仅对剩余新积分设置到期日', async () => {
  const db = account({pointsDebt:20});
  const first = await apply(db,10,'award',17,'a');
  assert.equal(first.scoreDebt,3);
  assert.equal(first.scores,0);
  assert.deepEqual((await apply(db,11,'award',5,'b')).scoreLots,[{amount:2,expiresAt:year+11}]);
  assert.equal((await getMember(db,'owner',12)).scoreDebt,0);
});

test('重复用户、错误批次和过期账户不得获得额外优惠', async () => {
  const db = account({growth:200,memberStatus:'SUSPENDED'});
  assert.equal((await getMember(db,'owner',1)).level,1);
  db.rows('users').push(user);
  await assert.rejects(getMember(db,'owner',1),{code:'CLUB_DUPLICATE'});
  for (const extra of [{scoreLots:[null]}, {scoreLots:[{amount:5,expiresAt:10}]},
    {balanceCents:-9}, {frozenLots:[{amount:-1}]}]) {
    await assert.rejects(getMember(account(extra),'owner',1),{code:'CLUB_DATA_INVALID'});
  }
});
