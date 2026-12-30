'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { build } = require('../preview/build');
const { createMock } = require('../preview/mock');
const { createOperations } = require('../preview/mock/operations');
const { CATALOG, OFFERS } = require('../backend/club/benefitService/catalog');
const { goods } = require('../config/goods_data.json');

function fixture() {
  const dispatch = createMock({goods,offers:OFFERS,scores:CATALOG.map(i=>({...i,status:1,stock:20})),createOperations});
  const call = (action, fields) => dispatch({name:'mp_benefitService',data:{action,...fields}}).result;
  const ok = (action,fields) => {
    const result=call(action,fields);
    assert.equal(result.success,true,result.errMsg);
    return result.data;
  };
  return {call,ok};
}

test('商家预览与顾客包隔离，均不嵌入服务端密钥或真实发卡代码', () => {
  for (const merchant of [true,false]) {
    const html=build({merchant});
    assert.equal(html.includes('"miniprogram/pages/marketing-management/marketing-management.js":function'),merchant);
    assert.equal(html.includes('"preview/mock/operations.js":function'),merchant);
    const backendIds = [...html.matchAll(/"(backend\/club\/benefitService\/[^"]+)":function/g)].map(m => m[1]);
    const permitted = ['backend/club/benefitService/collection-core.js'];
    if (merchant) permitted.push('backend/club/benefitService/insights-core.js');
    assert.deepEqual(backendIds.sort(),permitted);
    assert.doesNotMatch(html,/MP_CLUB_SECRET|wx-server-sdk|node:crypto/);
    assert.ok(html.includes("connect-src 'none'"));
  }
});

test('离线会员变动及库存传给顾客，顾客兑换回写，演示重置不污染初始数据', () => {
  const {ok,call}=fixture();
  const person=ok('ops.members',{query:'小甜'}).items[0];
  const job={id:person.id,version:person.version,requestId:'adjust-001',delta:120};
  ok('ops.adjust',job);
  ok('ops.adjust',job);
  assert.equal(ok('club.summary').scores,1800);
  const row=ok('ops.stock').items[1];
  ok('ops.saveStock',{...row,stock:1,requestId:'stock-001'});
  ok('redeem',{scoreItemId:row.id,requestId:'redeem-001'});
  assert.equal(ok('ops.stock').items[1].stock,0);
  assert.equal(call('ops.saveStock',{...row,stock:20,requestId:'stock-002'}).code,'OPS_CONFLICT');
  assert.equal(fixture().ok('club.summary').scores,1680);
});

test('商家演示发卡后可在顾客端绑定，活动配置不会重写已领取的券', () => {
  const {ok,call}=fixture();
  const job={amountCents:18800,days:180,requestId:'gift-001'};
  const gift=ok('ops.issueGift',job);
  assert.equal(ok('ops.issueGift',job).pin,undefined);
  ok('club.bindGift',{cardNo:gift.cardNo,pin:gift.pin});
  assert.equal(ok('club.summary').balanceCents,18800);
  assert.equal(ok('ops.gifts').items[0].status,'BOUND');
  assert.equal(call('ops.voidGift',{...gift,requestId:'void-001'}).success,false);
  const row=ok('ops.offers').items[0];
  ok('club.claim',{offerId:row.id});
  ok('ops.saveOffer',{...row,title:'新活动',days:7,faceCents:1880,requestId:'offer-001'});
  assert.equal(ok('club.summary').offers[0].title,'新活动');
  assert.equal(ok('listBenefits').items[0].itemSnapshot.title,row.title);
  assert.equal(fixture().ok('ops.offers').items[0].title,row.title);
});

test('经营演示关联本次支付，不重复计算，排行按商品合并，空场景和顾客端隔离', () => {
  const now=()=>Date.UTC(2026,11,29,9);
  const dispatch=createMock({goods,offers:OFFERS,createOperations,now});
  const api=(name,action,data={},scene) => {
    const {result}=dispatch({name:'mp_'+name,data:{action,...data}},scene);
    assert.ok(result.success,result.errMsg);
    return result.data;
  };
  const report=(days=7,scene)=>api('benefitService','ops.insights',{days},scene);
  const before=report();
  assert.ok(before.simulated);
  const cart=api('getCartList');
  const options={requestId:'test-live-cart',cartItemIds:[cart[0]._id],fulfillmentType:'STORE_PICKUP',
    scheduleSlot:api('orderService','getConfig').slots[0],club:{benefitId:'',useBalance:false}};
  const quote=api('orderService','club.quote',options);
  options.club.expectedTotalCents=quote.totalPriceCents;
  const orderId=api('orderService','create',options).order._id;
  assert.equal(report().current.netCents,before.current.netCents);
  api('orderService','payment.create',{orderId});
  api('orderService','payment.create',{orderId});
  assert.equal(report().current.netCents,before.current.netCents+quote.totalPriceCents);
  assert.equal(report().current.orderCount,before.current.orderCount+1);
  assert.equal(report(30).products.length,8);
  assert.equal(report(7,'empty').current.orderCount,0);
  assert.equal(report(1).series.length,18);
  const customer=build();
  assert.doesNotMatch(customer,/pages\/business-insights|insights-core\.js/);
});
