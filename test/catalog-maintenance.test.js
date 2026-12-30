'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {cakeSpec,planBatch}=require('../miniprogram/utils/catalog-maintenance');
const {createCatalog}=require('../preview/mock/catalog');
const {goods}=require('../config/goods_data.json');

function fixture(){
  const rows=structuredClone(goods);
  const call=createCatalog(rows);
  return {rows,call};
}

test('分类条件在分页前生效，游标不能跨分类，批量移类失败不保存部分结果',()=>{
  const {rows,call}=fixture();
  const list=category=>({action:'list',category,pageSize:1});
  const first=call(list('birthday')).data;
  assert.equal(first.items[0].category,'birthday');
  assert.equal(first.hasMore,true);
  assert.equal(call({...list('couple'),cursor:first.nextCursor}).code,'INVALID_CURSOR');
  const jobs=planBatch(rows.slice(0,2),{type:'category',value:'kids'});
  jobs[1].expectedVersion++;
  assert.equal(call({action:'batch',jobs}).code,'VERSION_CONFLICT');
  assert.equal(rows[0].category,'birthday');
  jobs[1].expectedVersion--;
  assert.equal(call({action:'batch',jobs}).data.count,2);
  assert.equal(rows[0].category,'kids');
});

test('只复制夹心不替换尺寸、主图、商品价格或推荐，支持上下层独立口味',()=>{
  const {rows,call}=fixture();
  const source=cakeSpec();
  source.filling=['布丁'];source.filling2=['芋泥','布丁'];
  source.size[0].priceDeltaCents=999;
  const row=rows[0],before=structuredClone(row);
  const jobs=planBatch([row],{type:'spec',scope:'layers',source});
  assert.deepEqual(row,before);
  assert.equal(call({action:'batch',jobs}).data.count,1);
  const product=rows[0];
  for (const key of ['imageUrl','priceCents','isRecommend','name']) assert.equal(product[key],before[key]);
  assert.deepEqual(product.specConfig.filling2,['芋泥','布丁']);
  assert.equal(product.specConfig.size[0].priceDeltaCents,0);
});

test('单层转双层按商品保留各自口味，跳过已是双层的商品',()=>{
  const {rows}=fixture();
  rows[0].specConfig.filling=['草莓'];
  rows[1].specConfig.filling=['奶冻'];
  rows[2].specConfig.filling2=['原味'];
  const jobs=planBatch(rows.slice(0,3),{type:'spec',scope:'double'});
  assert.deepEqual(jobs.map(job=>job.product.specConfig.filling2),[['草莓'],['奶冻']]);
  assert.notEqual(jobs[0].product.specConfig.filling2,jobs[0].product.specConfig.filling);
});

test('批量售价按分处理，拦截超过上限、无变化、无效加价购和不合法价格',()=>{
  const {rows}=fixture();
  assert.equal(planBatch(rows,{type:'price',value:'138.04'})[0].product.priceCents,13804);
  assert.throws(()=>planBatch(Array(51).fill(rows[0]),{type:'off'}),/50/);
  assert.throws(()=>planBatch(rows,{type:'on'}),/无需修改/);
  assert.throws(()=>planBatch(rows,{type:'price',value:'3.001'}),/两位小数/);
  Object.assign(rows[2],{addonEnabled:true,addonPriceCents:1500});
  assert.throws(()=>planBatch(rows,{type:'price',value:'15'}),/加价购/);
});

test('批量套用尺寸属性组后各商品沿用组内完整售价，保留原口味',async()=>{
  const {rows}=fixture();
  const {groupSources}=require('../miniprogram/utils/catalog-maintenance');
  const {attributes,toForm}=require('../miniprogram/pages/product-edit/spec-form');
  const store=require('../preview/desktop/store').createStore(rows);
  const options=[{name:'6寸',priceYuan:'168.80'},{name:'8寸',priceYuan:'215.60'}];
  await attributes.save(store,'size','标准蛋糕',options);
  const [choice]=groupSources(store,'size');
  const jobs=planBatch(rows,{type:'spec',scope:'size',source:choice.specConfig,sourcePriceCents:choice.priceCents});
  for (const {product} of jobs) {
    assert.equal(product.priceCents,16880);
    assert.deepEqual(toForm(product).specConfig.size,options);
    assert.equal(product.specConfig.size[1].priceDeltaCents,4680);
  }
});
