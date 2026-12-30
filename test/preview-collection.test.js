'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMock } = require('../preview/mock');
const { createOperations } = require('../preview/mock/operations');
const { OFFERS } = require('../backend/club/benefitService/catalog');
const { defaultSpec } = require('../miniprogram/utils/goods-spec');

function fixture() {
  const goods = structuredClone(require('../preview/demo-goods'));
  Object.assign(goods[7], {addonEnabled:true,addonPriceCents:100});
  const mock = createMock({goods, offers:OFFERS, createOperations, now:() => Date.UTC(2026,11,28)});
  const call = (name,data,scene) => mock({name:'mp_'+name,data},scene).result;
  const club = (action,fields) => call('benefitService',{action,...fields});
  const progress = () => club('club.collection').data;
  const shop = (action,fields) => call('orderService',{action,...fields});
  const scheduleSlot = shop('getConfig').data.slots[0];
  let sequence = 0;

  function line(index,quantity=1,size=0) {
    const config = goods[index-1].specConfig;
    return {goodsId:'goods-'+index, quantity, spec:{...defaultSpec(config),size:config.size[size].name}};
  }
  function checkout(items,addon) {
    const cartItemIds = items.map(row => call('syncCart',{items:[row]}).data.cartItemId);
    const fields = {cartItemIds,fulfillmentType:'STORE_PICKUP',scheduleSlot,addon,
      requestId:'checkout-'+(++sequence),club:{benefitId:'',useBalance:false}};
    fields.club.expectedTotalCents = shop('club.quote',fields).data.totalPriceCents;
    return shop('create',fields).data.order._id;
  }
  const pay = orderId => assert.ok(shop('payment.create',{orderId}).success);
  return {call,club,shop,progress,line,checkout,pay};
}

test('图鉴跟随有效订单，规格、数量、加购不多算，退款保留其他有效购买', () => {
  const {call,shop,progress,line,checkout,pay} = fixture();
  assert.deepEqual(progress().goodsIds,['goods-2']);
  const cancelled = checkout([line(3)]);
  assert.ok(shop('operate',{orderId:cancelled,orderAction:'cancel'}).success);
  const first = checkout([line(1,3),line(1,1,1)],line(8));
  assert.deepEqual(progress().goodsIds,['goods-2']);
  pay(first);
  pay(first);
  assert.deepEqual(progress().goodsIds,['goods-1','goods-2']);
  const second = checkout([line(1),line(4)]);
  pay(second);
  assert.deepEqual(progress().goodsIds,['goods-1','goods-2','goods-4']);
  assert.deepEqual(call('benefitService',{action:'club.collection'},'empty').data.goodsIds,[]);
  assert.ok(shop('refund.request',{orderId:first}).success);
  assert.deepEqual(progress().goodsIds,['goods-1','goods-2','goods-4']);
  assert.ok(shop('refund.request',{orderId:second}).success);
  assert.deepEqual(progress().goodsIds,['goods-2']);
});

test('三档图鉴仅发放一次，领奖后余额同步顾客、商家会员详情与积分流水', () => {
  const {call,club,progress,line,checkout,pay} = fixture();
  const claim = (threshold,requestId,extra) => club('club.claimCollection',{threshold,requestId,...extra});
  assert.equal(club('club.collection',{openid:'someone'}).code,'INVALID_ARGUMENT');
  assert.equal(claim(3,'early-001').code,'COLLECTION_NOT_READY');
  pay(checkout([1,3,4,5,6,7,8].map(index => line(index))));
  assert.equal(progress().goodsIds.length,8);
  const before = progress().scores;
  assert.equal(claim(3,'forged-01',{points:10000}).code,'INVALID_ARGUMENT');
  assert.equal(claim(1,'forged-02').code,'INVALID_ARGUMENT');
  assert.equal(claim(3,'x').code,'INVALID_ARGUMENT');
  for (const [threshold,points] of [[3,100],[5,200],[8,500]]) {
    const requestId = 'reward-00'+threshold;
    assert.equal(claim(threshold,requestId).data.awarded,points);
    const replay = claim(threshold,requestId);
    assert.equal(replay.idempotent,true);
    assert.equal(replay.data.awarded,0);
    assert.equal(claim(threshold,requestId+'-retry').data.awarded,0);
  }
  assert.equal(claim(5,'reward-003').code,'REQUEST_CONFLICT');
  assert.ok(progress().milestones.every(item => item.claimed));
  assert.equal(progress().scores,before+800);
  assert.equal(call('getUserInfo').data.scores,before+800);
  assert.equal(club('club.summary').data.scores,before+800);
  const member = club('ops.members',{query:'小甜'}).data.items[0];
  assert.equal(member.scores,before+800);
  const ledger = club('club.ledger').data.items.filter(row => row.type === 'collection');
  assert.deepEqual(club('ops.member',{id:member.id}).data.logs.filter(row => row.type === 'collection'),ledger);
  assert.deepEqual(ledger.map(row => row.scoresChange),[500,200,100]);
  assert.equal(ledger[2].title,'蛋糕图鉴 · 点亮 3 款');
  assert.ok(fixture().progress().milestones.every(item => !item.claimed));
});

test('会员暂停后可查看图鉴，暂不能领取奖励', () => {
  const {club,progress,line,checkout,pay} = fixture();
  pay(checkout([line(1),line(3)]));
  const {id,version} = club('ops.members',{query:'小甜'}).data.items[0];
  assert.ok(club('ops.status',{id,version,memberStatus:'SUSPENDED',requestId:'pause-001'}).success);
  assert.equal(progress().goodsIds.length,3);
  assert.equal(club('club.claimCollection',{threshold:3,requestId:'reward-003'}).code,'MEMBER_INACTIVE');
  assert.equal(progress().milestones[0].claimed,false);
});
