'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer } = require('../preview/shared-server');

async function demo(t) {
  const {server,base} = await startServer();
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = new URL(base).origin;
  async function post(data,status = 200,headers = {}) {
    const response = await fetch(base+'api',{method:'POST',headers:{
      'Content-Type':'application/json', Origin:origin, ...headers
    },body:JSON.stringify(data)});
    const result = await response.json();
    if (status !== null) assert.equal(response.status,status,result.error);
    if (response.status !== 200) assert.ok(result.code && result.error);
    return result;
  }
  const mock = async (name,data) => (await post({kind:'mock',request:{name:'mp_'+name,data},scene:'normal'})).result;
  const sync = (revision = -1) => post({kind:'sync',revision});
  return {base,origin,post,mock,sync};
}

test('默认只提供本机演示页面，校验访问地址、请求来源、类型和大小',async t => {
  const {base,origin,post} = await demo(t);
  assert.match(base,/^http:\/\/127\.0\.0\.1:\d+\/[\w-]{32}\/$/);
  for (const page of ['admin','mobile']) {
    const result = await fetch(base+page);
    assert.equal(result.status,200);
    assert.equal(result.headers.get('cache-control'),'no-store');
    const html = await result.text();
    assert.ok(html.includes("connect-src 'self'"));
    assert.ok(html.includes('"shared":true,"desktop":'+(page==='admin')));
  }
  for (const url of [origin+'/',base+'api',base+'package.json']) {
    assert.equal((await fetch(url)).status,404);
  }
  await post({kind:'sync'},403,{Origin:'null'});
  await post({kind:'sync'},415,{'Content-Type':'text/plain'});
  for (const [headers,status] of [[{Host:'localhost'},403],[{'Content-Length':67108865},413]]) {
    await new Promise((resolve,reject) => {
      const req = http.request(base+'api',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers}},res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error',reject);
      req.end();
    }).then(actual => assert.equal(actual,status));
  }
});

test('两端共享图片、商品和上下架状态，过期写入、无效批次及模拟接口直接改商品均被拒绝',async t => {
  const {sync,post,mock,base} = await demo(t);
  const {state} = await sync();
  assert.deepEqual(await sync(0),{activity:0,state:null});
  const product = Object.fromEntries(['name','priceCents','imageUrl','category','detailImageUrls','desc',
    'isRecommend','addonEnabled','addonPriceCents','specConfig'].map(key => [key,state.goods[0][key]]));
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const job = {action:'create',product:{...product,name:'演示商品',imageUrl:image}};
  const save = (revision,jobs,status) => post({kind:'products',revision,jobs},status);
  const forbidden = await post({kind:'mock',request:{name:'mp_catalogAdminService',data:job}},403);
  assert.equal(forbidden.code,'FORBIDDEN_ACTION');
  await save(0,[{...job,product:{...job.product,imageUrl:'file:///example.png'}}],400);
  await save(0,[job,{...job,product:{...job.product,priceCents:-1}}],400);
  assert.equal((await sync(0)).state,null);
  const {results} = await save(0,[job]);
  const {goodsId,version} = results[0].data;
  const detail = () => mock('getGoodsDetail',{goodsId});
  assert.equal((await detail()).success,false);
  const {state:published} = await save(1,[{action:'setStatus',goodsId,expectedVersion:version,status:1}]);
  assert.equal(published.uploads[(await detail()).data.product.imageUrl],image);
  assert.equal((await save(0,[job],409)).code,'VERSION_CONFLICT');
  assert.equal((await sync(1)).state.revision,2);
  const other = await demo(t);
  assert.notEqual(new URL(other.base).pathname,new URL(base).pathname);
  assert.deepEqual((await other.sync()).state,state);
});

test('共享演示按购物车分类筛选，保存或关闭立即生效，保留独立配置版本',async t => {
  const {sync,post,mock} = await demo(t);
  const {state} = await sync();
  const [first, inCart, third, fourth] = state.goods;
  const config = {enabled:true,limit:2,rules:[
    {goodsId:first.goodsId,category:'kids'},
    {goodsId:third.goodsId,category:inCart.category},
    {goodsId:fourth.goodsId,category:''}
  ]};
  const save = {kind:'pairings',config,expectedVersion:0,revision:0};
  const cart = async () => (await mock('getRecommendGoods',{scene:'cart'})).data.map(row=>row.goodsId);
  const home = (await mock('getRecommendGoods')).data;
  const written = await post(save);
  assert.equal(written.results.version,1);
  assert.deepEqual(written.state.pairings.config,config);
  assert.deepEqual(await cart(),[fourth.goodsId,third.goodsId]);
  assert.equal((await post(save,409)).code,'VERSION_CONFLICT');
  assert.equal((await post({...save,revision:1},400)).code,'VERSION_CONFLICT');
  const hidden = await post({...save,config:{...config,enabled:false},expectedVersion:1,revision:1});
  assert.equal(hidden.results.version,2);
  assert.deepEqual(await cart(),[]);
  assert.deepEqual((await mock('getRecommendGoods')).data,home);
  assert.deepEqual((await sync()).state.decoration,{revision:0,...state.decoration});
});

test('装修草稿和发布版分离，同一版本并发保存仅一份生效',async t => {
  const {sync,post} = await demo(t);
  const value = (await sync()).state.decoration.draft;
  value.announcement = '试营业';
  value.slots.collection.title='本周推荐';
  Object.assign(value.slots.stories,{layout:'right',tone:'light'});
  value.banners.celebration.src='/image/brand/poster-1.jpg';
  value.slots.myCollection.link='scores';
  const message = {kind:'decor',value,publish:false,revision:0};
  await post({...message,value:{...value,logo:'https://example.invalid/logo.jpg'}},400);
  for (const change of [
    v=>{v.slots.stories.link='https://example.invalid/';},
    v=>{v.slots.stories.layout='not-a-layout';},
    v=>{v.slots.stories.tone='not-a-tone';},
    v=>{v.banners.celebration.src='wxfile://store/private.jpg';},
    v=>{delete v.slots.myRewards;},
    v=>{v.posters[0].link='staff-workbench';}
  ]) {
    const copy=structuredClone(value);
    change(copy);
    await post({...message,value:copy},400);
  }
  const {state} = await post(message);
  assert.equal(state.decoration.draft.announcement,'试营业');
  assert.equal(state.decoration.published.announcement,'');
  const save = () => post({...message,publish:true,revision:1},null);
  const writes = await Promise.all([save(),save()]);
  assert.equal(writes.filter(item => item.state).length,1);
  assert.equal(writes.filter(item => item.code === 'VERSION_CONFLICT').length,1);
  const current = await sync(1);
  assert.equal(current.state.decoration.published.announcement,'试营业');
  assert.deepEqual(current.state.decoration.published.slots,value.slots);
  assert.deepEqual(current.state.decoration.published.banners,value.banners);
  assert.equal(current.state.revision,2);
  assert.equal(current.activity,0);
});

test('仅成功的订单写入通知其他设备，查价、失败、重复提交和查询均不产生提醒',async t => {
  const {mock,sync} = await demo(t);
  const order = (action,data) => mock('orderService',{action,...data});
  const cart = (await mock('getCartList')).data;
  const payload = {cartItemIds:[cart[0]._id],fulfillmentType:'STORE_PICKUP',
    scheduleSlot:(await order('getConfig')).data.slots[0],club:{benefitId:'',useBalance:false}};
  const quote = (await order('club.quote',payload)).data;
  assert.equal((await order('create',payload)).success,false);
  assert.equal((await sync(0)).activity,0);
  payload.club.expectedTotalCents = quote.totalPriceCents;
  payload.requestId = 'test-preview';
  const {order:{_id:orderId}} = (await order('create',payload)).data;
  assert.equal((await order('create',payload)).data.idempotentReplay,true);
  assert.equal((await sync(0)).activity,1);
  assert.equal((await order('payment.create',{orderId})).success,true);
  assert.equal((await order('payment.query',{orderId})).success,true);
  assert.equal((await order('list')).data.orders[0]._id,orderId);
  assert.deepEqual(await sync(0),{state:null,activity:2});
  const ticket = (await order('staff.orderDetail',{orderId})).data.order;
  const advance = {orderId,requestId:'staff-demo',expectedVersion:ticket.version};
  assert.equal((await order('staff.orderAdvance',advance)).data.order.status,'BAKING');
  assert.equal((await order('staff.orderAdvance',advance)).data.idempotent,true);
  assert.equal((await order('detail',{orderId})).data.order.status,'BAKING');
  assert.deepEqual(await sync(0),{state:null,activity:3});
});

test('同一演示服务中手机保存的属性组可供电脑读取，冲突不覆盖',async t=>{
  const {sync,post}=await demo(t);
  const job={action:'save',key:'filling',name:'果茶',options:[{name:'桃子'},{name:'乌龙'}],expectedVersion:0};
  const result=await post({kind:'attribute',job,revision:0});
  const {state}=await sync(0);
  assert.equal(state.groups[0].name,'果茶');
  assert.equal(state.groups[0].preview,'桃子、乌龙');
  assert.equal(result.state.revision,1);
  await post({kind:'attribute',job,revision:0},409);
  await post({kind:'attribute',job,revision:1},400);
  assert.equal((await sync()).state.groups.length,1);
  await post({kind:'attribute',job:{action:'remove',name:job.name,expectedVersion:state.groups[0].version},revision:1});
  assert.deepEqual((await sync()).state.groups,[]);
});
