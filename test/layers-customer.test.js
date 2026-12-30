'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createShop } = require('../preview/mock/shop');
const { formatOrder } = require('../miniprogram/utils/order-view');
const cart = require('../miniprogram/services/cart');
const {
  normalizeSpecOptions, specKeysFor, specSectionsFor, defaultSpec, isSameSpec, isSelectableSpec,
  formatSpecLines, calculatePriceCents
} = require('../miniprogram/utils/goods-spec');

function sample() {
  return {
    goodsId:'layered', name:'双层蛋糕', price:120, priceCents:12000, status:1,
    imageUrl:'/image/goods/商品_01.jpg', addonEnabled:true, addonPriceCents:8800,
    specConfig:{
      size:[{name:'6寸',priceDeltaCents:0},{name:'8寸',priceDeltaCents:6000}],
      filling:['芋泥','草莓'], filling2:['布丁','草莓'], card:['无'], candle:['无'], mention:['无'],
      packaging:[{name:'标准',priceDeltaCents:100}], cream:[{name:'标准',priceDeltaCents:0}]
    }
  };
}

function page(t, name) {
  let definition;
  const file = require.resolve('../miniprogram/pages/' + name + '/' + name);
  global.Page = value => { definition = value; };
  require(file);
  delete global.Page;
  t.after(() => { delete require.cache[file]; delete global.wx; });
  return {...definition, data:structuredClone(definition.data), setData(data){ Object.assign(this.data,data); }};
}

test('双层夹心分别校验，允许两层同味，计价只计算有加价的规格', () => {
  const {specConfig} = sample();
  const options = normalizeSpecOptions(specConfig);
  const spec = defaultSpec(options);
  assert.deepEqual(specKeysFor(spec), ['size','filling','filling2','card','candle','mention','packaging','cream']);
  assert.deepEqual(specSectionsFor(options).slice(1,3).map(item => item.label), ['上层夹心','下层夹心']);
  assert.equal(calculatePriceCents(12000,spec,options),12100);
  assert.equal(calculatePriceCents(12000,{...spec,size:'8寸',filling:'草莓',filling2:'草莓'},options),18100);
  assert.equal(calculatePriceCents(12000,{...spec,filling2:'芋泥'},options),null);
  const single = {...spec};
  delete single.filling2;
  assert.equal(isSameSpec(single,spec),false);
  assert.equal(isSelectableSpec(single,options),false);
  for (const bad of [[],null,[' '],['芋泥','芋泥'],[{name:'饼干',priceDeltaCents:5}],Array.from({length:31},(_,i)=>String(i))]) {
    const invalid = normalizeSpecOptions({...specConfig,filling2:bad});
    assert.equal(isSelectableSpec(defaultSpec(invalid),invalid),false);
  }
  delete specConfig.filling2;
  assert.equal(specKeysFor(specConfig).length,7);
  assert.equal(isSelectableSpec(single,specConfig),true);
  assert.equal(isSelectableSpec(spec,specConfig),false);
  assert.equal(formatSpecLines(single).core,'6寸 · 芋泥');
});

test('顾客按原顺序看到各尺寸完整售价，包装与奶油仍单独加价', () => {
  const {specConfig} = sample();
  specConfig.size = [{name:'8寸',priceDeltaCents:4999},{name:'6寸',priceDeltaCents:0},{name:'7寸',price:27.5}];
  specConfig.cream = [{name:'奶油加量',priceDeltaCents:600}];
  const options = normalizeSpecOptions(specConfig,12001);
  assert.deepEqual(options.size.map(row => row.sizePriceText),['170.00','120.01','147.51']);
  assert.equal(options.packaging[0].price,1);
  assert.equal(options.cream[0].price,6);
  assert.equal(options.cream[0].sizePriceText,undefined);
  assert.equal(specConfig.size[0].sizePriceText,undefined);
  const first = defaultSpec(options);
  assert.equal(calculatePriceCents(12001,first,options),17700);
  assert.equal(calculatePriceCents(12001,{...first,size:'7寸'},options),15451);
});

test('点单、详情和购物车可分别选择两层，改层数后重新确认并保留仍可用的口味', async t => {
  const product = sample();
  const shop = createShop({goods:[product]});
  global.wx = {showToast(){},cloud:{callFunction:async ({name,data}) => ({result:shop(name.slice(3),data)})}};
  const list = page(t,'goods');
  list.data.filteredGoods = [product];
  list.onCartIconTap({currentTarget:{dataset:{id:product.goodsId}}});
  const detail = page(t,'goods-detail');
  detail._active = true;
  detail._sequence = 0;
  detail.data.goodsId = product.goodsId;
  await detail.loadProduct();
  const basket = page(t,'cart');
  const old = defaultSpec(product.specConfig);
  delete old.filling2;
  basket.openEditor({...product,currentBasePriceCents:12000,specData:{...old,filling:'草莓'}},false);
  assert.equal(basket.data.selectedSpec.filling,'草莓');
  for (const item of [list,detail,basket]) {
    assert.deepEqual(item.data.specOptions.size.map(row => row.sizePriceText),['120.00','180.00']);
    item.onSpecOptionTap({currentTarget:{dataset:{spec:'size',name:'8寸'}}});
    assert.equal(item === basket ? item.data.editTotalPrice : item.data.totalPrice,'181.00');
    item.onSpecOptionTap({currentTarget:{dataset:{spec:'size',name:'6寸'}}});
    assert.equal(item.data.specSections[2].label,'下层夹心');
    item.onSpecOptionTap({currentTarget:{dataset:{spec:'filling',name:'芋泥'}}});
    item.onSpecOptionTap({currentTarget:{dataset:{spec:'filling2',name:'草莓'}}});
    assert.equal(item.data.currentSpecCore,'6寸 · 上层：芋泥 · 下层：草莓');
    item.onSpecOptionTap({currentTarget:{dataset:{spec:'filling2',name:'芋泥'}}});
    assert.equal(item.data.selectedSpec.filling2,'草莓');
  }
  delete product.specConfig.filling2;
  list.onCartIconTap({currentTarget:{dataset:{id:product.goodsId}}});
  assert.equal(list.data.specSections.length,7);
  assert.equal(list.data.selectedSpec.filling2,undefined);
});

test('仅下层不同的商品分开计数，购物车修改和下单保留结构化选项与双层摘要', async () => {
  const product = sample();
  const shop = createShop({goods:[product]});
  const spec = defaultSpec(product.specConfig);
  const sync = row => shop('syncCart',{items:[{goodsId:product.goodsId,quantity:1,...row}]});
  const other = {...spec,filling2:'草莓'};
  const first = sync({spec:other}).data.cartItemId;
  assert.equal(sync({spec:other}).data.cartItemId,first);
  const rows = shop('getCartList').data;
  assert.deepEqual(rows.map(item => item.quantity),[1,2]);
  assert.equal(rows[1].specData.filling2,'草莓');
  assert.deepEqual(cart.parseSpec(rows[1].spec),other);
  assert.equal(cart.parseSpec(rows[1].spec.replace('下层：草莓','下层：')),null);
  const client = {cloud:{callFunction:async () => ({result:{success:true,data:rows.map(item => ({...item,specData:null}))}})}};
  assert.equal(await cart.resolveCartItemId({success:true},product.goodsId,other,client),first);
  const edited = {...other,filling:'草莓'};
  assert.ok(sync({_id:first,spec:edited,quantity:2}).success);
  const scheduleSlot = shop('orderService',{action:'getConfig'}).data.slots[0];
  const {order} = shop('orderService',{action:'create',requestId:'layered-order',cartItemIds:[first],scheduleSlot,fulfillmentType:'STORE_PICKUP'}).data;
  assert.equal(order.subtotalCents,24200);
  assert.deepEqual(order.items[0].spec,edited);
  assert.match(formatOrder(order).items[0].specLabel,/上层：草莓 · 下层：草莓/);
});

test('加价购支持双层选择并按有效规格核价，禁止遗漏下层', async t => {
  const product = sample();
  const club = {price:order => ({success:true,data:{totalPriceCents:order.subtotalCents}})};
  const shop = createShop({goods:[product],club});
  const order = data => shop('orderService',data);
  const checkout = page(t,'checkout');
  checkout._pageActive = true;
  checkout.data.clubEnabled = true;
  checkout.refreshPrice = () => {};
  checkout._baseSubtotalCents = 12100;
  global.wx = {cloud:{callFunction:async ({data}) => {
    if (data.action === 'club.summary') return {result:{success:true,data:{balanceCents:0,enabled:true}}};
    if (data.action === 'listBenefits') return {result:{success:true,data:{items:[]}}};
    return {result:order(data)};
  }}};
  await checkout.loadClub();
  checkout.selectAddon({detail:{value:'1'}});
  checkout.selectAddonLayer({currentTarget:{dataset:{layer:'filling2'}},detail:{value:'1'}});
  assert.equal(checkout.data.subtotalText,'210.00');
  const addon = checkout.data.selectedAddon;
  assert.equal(addon.spec.filling2,'草莓');
  const data = {action:'create',requestId:'addon',cartItemIds:[shop('getCartList').data[0]._id],
    scheduleSlot:order({action:'getConfig'}).data.slots[0],fulfillmentType:'STORE_PICKUP'};
  const bad = structuredClone(addon);
  delete bad.spec.filling2;
  assert.equal(order({...data,addon:bad}).code,'INVALID_SPEC');
  const result = order({...data,addon}).data.order;
  assert.equal(result.totalPriceCents,21000);
  assert.equal(result.items[1].addon,true);
  assert.match(result.items[1].specText,/上层：芋泥 · 下层：草莓/);
});
