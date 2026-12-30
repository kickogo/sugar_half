'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('../preview/build');
const {createStore}=require('../preview/desktop/store');
const {ENV_ID}=require('../miniprogram/services/cloud');
const {goods}=require('../config/goods_data.json');

test('离线电脑及手机工作台共用商品编辑、接单和装修模块，顾客包不载入管理模块',()=>{
  for(const [merchant,desktop] of [[false,false],[true,true],[true,false]]) {
    const html=build({merchant,desktop});
    for(const id of ['desktop/main','desktop/bridge','mock/catalog','desktop/decor','desktop/import']) {
      assert.equal(html.includes('"preview/'+id+'.js":function'),merchant);
    }
    for(const page of ['product-management','product-edit','staff-workbench','store-decoration']) {
      assert.equal(html.includes('"miniprogram/pages/'+page+'/'+page+'.js":function'),merchant);
    }
    assert.equal(html.includes('"miniprogram/services/decoration-admin.js":function'),merchant);
    assert.equal(html.includes('"desktop":true'),desktop);
    assert.ok(html.includes("connect-src 'none'"));
    assert.ok(!html.includes('"preview/desktop/linked.js":function'));
    assert.ok(!html.includes(ENV_ID));
  }
});

test('离线商品快照只接受新版本，更新后保留顾客目录数组及装修草稿',async()=>{
  const local=createStore(goods),remote=createStore(goods);
  const before=local.snapshot(),catalog=local.goods;
  const row=before.goods[0];
  await remote.mutate([{action:'archive',goodsId:row.goodsId,expectedVersion:row.version}]);
  const draft=remote.decoration().draft;
  draft.announcement='周末配送调整';
  await remote.saveDecor(draft,false);
  local.acceptSnapshot(remote.snapshot());
  local.acceptSnapshot(before);
  assert.equal(catalog,local.goods);
  assert.ok(catalog[0].archived);
  assert.equal(local.decoration().draft.announcement,draft.announcement);
  assert.equal(local.published().announcement,'');
  assert.equal(local.decorationRevision(),1);
  assert.equal(local.revision(),2);
});

test('手机编辑保存仅在正常场景且页面有效时提交，版本冲突不得覆盖新价格',async()=>{
  const {createBridge}=require('../preview/desktop/bridge');
  const bridge=createBridge(goods);
  const mock=()=>({result:{success:false,code:'PREVIEW_EMPTY'}});
  const row=bridge.store.products()[0];
  const request={name:'mp_catalogAdminService',data:{
    action:'setStatus',goodsId:row.goodsId,status:0,expectedVersion:row.version
  }};
  assert.equal((await bridge.call(request,'empty',mock,()=>true)).result.code,'PREVIEW_EMPTY');
  await assert.rejects(bridge.call(request,'normal',mock,()=>false),/已离开/);
  assert.equal(bridge.store.revision(),0);
  assert.ok((await bridge.call(request,'normal',mock,()=>true)).result.success);
  assert.equal((await bridge.call(request,'normal',mock,()=>true)).result.code,'VERSION_CONFLICT');
  assert.equal(bridge.store.revision(),1);
  assert.equal(bridge.store.goods[0].status,0);
});
