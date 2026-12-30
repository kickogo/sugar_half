'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../preview/desktop/store');
const { attributes, copyForm, toProduct, toForm } = require('../miniprogram/pages/product-edit/spec-form');
const { goods } = require('../config/goods_data.json');

test('电脑端商品副本套用尺寸售价，保存后仍按原尺寸顺序展示，删除属性组保留副本',async () => {
  const store = createStore(goods);
  const [source] = store.products();
  const sizes = [{name:'8 寸',priceYuan:'259.50'},{name:'6 寸',priceYuan:'185.90'}];
  await attributes.save(store,'size','常规尺寸',sizes);
  const [group] = attributes.list(store);
  const form = attributes.apply(copyForm(source),group,'size');
  assert.equal(form.priceYuan,'185.90');
  const [result] = await store.mutate([{action:'create',product:toProduct(form)}]);
  await attributes.remove(store,group);
  assert.deepEqual(attributes.list(store),[]);
  const copy = store.products().find(row => row.goodsId === result.data.goodsId);
  assert.equal(copy.status,0);
  assert.equal(copy.isRecommend,false);
  assert.equal(copy.imageUrl,source.imageUrl);
  assert.equal(copy.priceCents,18590);
  assert.deepEqual(toForm(copy).specConfig.size,sizes);
  assert.deepEqual(store.products()[0],source);
});

test('跨窗口套用夹心时保留独立副本，过期版本及不同类型无法覆盖或删除',async () => {
  const first = createStore(goods), second = createStore(goods);
  const name = '常用夹心';
  await attributes.save(first,'filling2',name,[{name:'草莓'}]);
  second.acceptSnapshot(first.snapshot());
  const [original] = attributes.list(second);
  const form = attributes.apply(copyForm(second.products()[0]),original,'both');
  form.specConfig.filling2[0].name = '香草';
  assert.equal(form.specConfig.filling[0].name,'草莓');
  assert.equal(attributes.list(second)[0].options[0].name,'草莓');
  await attributes.save(first,'filling',name,[{name:'芋泥'}],original.version);
  second.acceptSnapshot(first.snapshot());
  const revision = second.revision();
  await assert.rejects(attributes.remove(second,original));
  await assert.rejects(attributes.save(second,'filling2',name,form.specConfig.filling2,original.version));
  const [latest] = attributes.list(second);
  await assert.rejects(attributes.save(second,'card',name,[{name:'插牌'}],latest.version));
  assert.equal(second.revision(),revision);
  assert.equal(latest.options[0].name,'芋泥');
  assert.equal(form.specConfig.filling2[0].name,'香草');
});


test('双层夹馅属性组分别保存上下层，批量套用后互不影响',async()=>{
  const {groupSources,planBatch}=require('../miniprogram/utils/catalog-maintenance');
  const store=createStore(goods);
  const options={upper:[{name:'草莓果酱'}],lower:[{name:'香草布丁'},{name:'芋泥'}]};
  await attributes.save(store,'fillingPair','草莓布丁双拼',options);
  const [group]=attributes.list(store);
  const form=attributes.apply(toForm(store.products()[0]),group,'both');
  assert.deepEqual(toProduct(form).specConfig.filling,['草莓果酱']);
  assert.deepEqual(toProduct(form).specConfig.filling2,['香草布丁','芋泥']);
  form.specConfig.filling2[0].name='修改';
  const [choice]=groupSources(store,'layers');
  const jobs=planBatch(store.products().slice(0,2),{type:'spec',scope:'layers',source:choice.specConfig});
  await store.mutate(jobs);
  for (const saved of store.products().slice(0,2)) {
    assert.deepEqual(saved.specConfig.filling,['草莓果酱']);
    assert.deepEqual(saved.specConfig.filling2,['香草布丁','芋泥']);
  }
  await assert.rejects(attributes.save(store,'fillingPair','缺少下层',{...options,lower:[]}),/保留/);
  assert.equal(attributes.list(store).length,1);
});
