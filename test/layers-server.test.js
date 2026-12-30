'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const { isBuiltin } = require('node:module');
const { assemble } = require('../scripts/build-catalog');
const { database } = require('../backend/postgres/adapter/mini-pg');
const bundles = assemble();
const identity = { openid: 'manager', envId: 'demo' };

// 直接载入候选包，远程 SDK 和数据库只用本地替身。
function load(name, target = 'core.js') {
  const files = bundles.get('mp_' + name);
  const mocks = new Map([['mini-sdk.js', { init() {}, database: () => ({}), protect: handler => handler }]]);
  function evaluate(file) {
    if (mocks.has(file)) return mocks.get(file);
    assert.ok(files.has(file), name + '/' + file);
    const mod = { exports: {} };
    mocks.set(file, mod.exports);
    const localRequire = request => {
      if (isBuiltin(request)) return require(request);
      const id = path.posix.join(path.posix.dirname(file), request);
      return evaluate(files.has(id) ? id : id + '.js');
    };
    vm.compileFunction(files.get(file), ['require','module','exports'], { filename:name+'/'+file })(localRequire, mod, mod.exports);
    mocks.set(file, mod.exports);
    return mod.exports;
  }
  return evaluate(target);
}

const admin = load('catalogAdminService');
const cart = load('syncCart');
const orders = load('orderService','pricing.js');
const getCart = load('getCartList','index.js')._test;
const priced = name => [{name,priceDeltaCents:0}];
const single = {
  size:[...priced('6寸'),{name:'8寸',priceDeltaCents:2000}], filling:['芋泥','草莓'],
  card:['无'], candle:['无'], mention:['无'], packaging:priced('常规'), cream:priced('标准')
};
const double = { ...single, filling2:['芒果','芋泥'] };
const choice = { size:'8寸',filling:'芋泥',card:'无',candle:'无',mention:'无',packaging:'常规',cream:'标准' };
const both = { ...choice, filling2:'芒果' };
const product = {
  name:'奶油蛋糕', priceCents:10000, category:'birthday', imageUrl:'cloud://demo.sugar-half-mp/product-images/demo.webp',
  detailImageUrls:[], desc:'', isRecommend:true, addonEnabled:true, addonPriceCents:6500, specConfig:double
};
const goods = {...product,_id:'p1',status:1,version:3,updatedAt:42};
const invalid = e => e.code === 'INVALID_SPEC';

test('商品管理与公开列表、详情、推荐和购物车读取保留上下层独立选项', () => {
  assert.equal(bundles.size,7);
  const normalized = admin.normalizeProduct(product,identity);
  assert.deepEqual(normalized.specConfig,double);
  const row = { ...goods, ...normalized };
  for (const result of [
    load('getGoodsList').normalizeGoods(row),load('getGoodsDetail').normalizeDetail(row),
    load('getRecommendGoods').normalizeGoods(row),getCart.currentGoodsContract(row)
  ]) {
    assert.deepEqual(result.specConfig.filling,double.filling);
    assert.deepEqual(result.specConfig.filling2,double.filling2);
  }
  for (const filling2 of [null,[],['芒果','芒果'],[{name:'芒果',priceDeltaCents:50}],Array.from({length:31},(_,i)=>'口味'+i)]) {
    const config = {...double,filling2};
    assert.throws(()=>admin.normalizeSpecConfig(config));
    assert.equal(getCart.normalizeSpecConfig(config),null);
    assert.throws(()=>cart.trustedCartSnapshot({...row,specConfig:config},both,1),invalid);
  }
  assert.throws(()=>admin.normalizeSpecConfig({...double,filling3:['芒果']}),invalid);
});

test('两层选择必须与对应白名单匹配，购物车键和履约文本保留层次，正价与加价购只按可加价规格计价',()=>{
  const snapshot = cart.trustedCartSnapshot(goods,both,2);
  assert.notEqual(snapshot.specKey,cart.trustedCartSnapshot(goods,{...both,filling2:'芋泥'},2).specKey);
  assert.deepEqual(snapshot.spec,both);
  assert.equal(snapshot.priceCents,12000);
  assert.match(snapshot.specText,/上层：芋泥 · 下层：芒果/);
  assert.equal(getCart.formatSpec(snapshot.spec),snapshot.specText);
  const item = orders.pricedOrderItem(goods,snapshot.spec,2);
  assert.deepEqual(item.spec,both);
  assert.equal(item.specText,snapshot.specText);
  assert.equal(item.unitPriceCents,12000);
  const addon = load('orderService','addon.js').pricedAddonItem(goods,both,1);
  assert.equal(addon.unitPriceCents,8500);
  assert.deepEqual(addon.spec,both);
  for (const spec of [choice, {...both,filling2:'草莓'}, {...both,filling:'芒果'}, {...both,extra:'无'},snapshot.specText]) {
    assert.throws(()=>cart.trustedCartSnapshot(goods,spec,1),invalid);
    assert.throws(()=>orders.pricedOrderItem(goods,spec,1),invalid);
  }
});

test('单层商品兼容旧版七项文字与合并键，拒绝误带第二层',()=>{
  const old = { ...goods, specConfig:single };
  const text = Object.values(choice).join(' · ');
  const saved = cart.trustedCartSnapshot(old,text,1);
  assert.deepEqual(saved.spec,choice);
  assert.equal(saved.specKey,require('../cloudfunctions/syncCart/core').canonicalSpecKey(choice));
  assert.equal(orders.pricedOrderItem(old,text,1).specText,text);
  assert.equal(getCart.formatSpec(choice),text);
  assert.throws(()=>orders.pricedOrderItem(old,both,1),invalid);
});

function handler(roles = [{role:'admin'}], failAt) {
  const table = new Map([['p1',goods],['p2',{...goods,_id:'p2',category:'kids'}]]);
  const reads = [];
  let writes = 0;
  const db = database(['roles','goods'],async ({ops,preview,expected}) => {
    const rows = new Map(table);
    const answers = ops.map(op => {
      if (op.table === 'mp_roles') return roles;
      if (op.action === 'get') {
        reads.push(op);
        if (op.where?.[0] === 'and' && op.where[1][0]?.[0] === 'in') {
          return op.where[1][0][2].flatMap(id=>rows.has(id)?[rows.get(id)]:[]);
        }
        return [goods,{...goods,_id:'p3'}];
      }
      const id = op.where[2];
      assert.equal(op.action,'update');
      if (id === failAt) throw new Error('模拟写入中断');
      rows.set(id,{...rows.get(id),...op.body});
      return 1;
    });
    assert.deepEqual(answers.slice(0,expected.length),expected);
    if (!preview && ops.some(op=>op.action==='update')) {
      writes++;
      for (const [id,row] of rows) table.set(id,row);
    }
    return answers;
  });
  const call = load('catalogAdminService','index.js')._test.createHandler(db,{ now:()=>88 });
  return { call:event=>call(event,identity), table, reads, writes:()=>writes };
}

test('分类过滤在服务端与搜索、状态同时生效，分页切换分类不可复用位置',async()=>{
  const {call,reads} = handler();
  const list = {action:'list',category:'birthday',pageSize:1,status:1,keyword:'奶油'};
  const first = await call(list);
  assert.deepEqual(first.items[0].specConfig,double);
  assert.match(JSON.stringify(reads[0].where),/category","birthday/);
  await call({...list,cursor:first.nextCursor});
  await assert.rejects(call({...list,cursor:first.nextCursor,category:'kids'}),{code:'INVALID_CURSOR'});
  await call({action:'list',category:''});
  assert.equal(reads.at(-1).where,undefined);
  for (const category of ['bad name','x'.repeat(41),1,null]) {
    await assert.rejects(call({...list,category}),{code:'INVALID_ARGUMENT'});
  }
});

const off = {action:'setStatus',goodsId:'p1',expectedVersion:3,status:0};
const edit = {action:'update',goodsId:'p2',expectedVersion:3,product};

test('批量修改一次原子提交，逐件更新版本并保留未指示修改的状态',async()=>{
  const { call, table, writes } = handler();
  assert.deepEqual(await call({action:'batch',jobs:[off,edit]}),{count:2});
  assert.equal(writes(),1);
  assert.equal(table.get('p1').status,0);
  assert.equal(table.get('p2').status,1);
  assert.equal(table.get('p2').category,'birthday');
  assert.deepEqual(table.get('p2').specConfig,double);
  assert.deepEqual(await call({...off,expectedVersion:4,status:1,userInfo:{}}),{goodsId:'p1',status:1,version:5});
});

test('任一冲突、缺失、无权、夹带字段或批次超限均整批失败',async()=>{
  const { call, table, writes } = handler();
  for (const [jobs,code] of [
    [[off,{...edit,expectedVersion:2}],'VERSION_CONFLICT'],
    [[off,{...edit,goodsId:'missing'}],'GOODS_NOT_FOUND'],
    [[off,{...edit,role:'admin'}],'INVALID_ARGUMENT'],
    [[off,off],'INVALID_ARGUMENT'],[[],'INVALID_ARGUMENT'],
    [Array.from({length:51},(_,i)=>({...off,goodsId:'g'+i})),'INVALID_ARGUMENT']
  ]) {
    await assert.rejects(call({action:'batch',jobs}),{code});
  }
  await assert.rejects(handler([]).call({action:'batch',jobs:[off]}),{code:'STAFF_FORBIDDEN'});
  assert.equal(writes(),0);
  assert.equal(table.get('p1').status,1);
});

test('一次提交 50 件，处理中断后不会留下前几件的修改',async()=>{
  const jobs = Array.from({length:50}, (_,i)=>({...off,goodsId:'cake-'+i}));
  for (const failAt of [undefined, 'cake-28']) {
    const { call, table, writes } = handler(undefined,failAt);
    for (const {goodsId} of jobs) table.set(goodsId,{...goods,_id:goodsId});
    const result = call({action:'batch',jobs});
    if (failAt) await assert.rejects(result,{code:'MINI_RPC_ERROR'});
    else assert.deepEqual(await result,{count:50});
    assert.equal(writes(),failAt ? 0 : 1);
    for (const job of jobs) {
      const row = table.get(job.goodsId);
      assert.equal(row.status,failAt ? 1 : 0);
      assert.equal(row.version,failAt ? 3 : 4);
    }
  }
});
