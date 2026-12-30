'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { menuCard } = require('../miniprogram/pages/goods/menu-card');
const cake = require('../preview/demo-goods')[0];
const fixed = Object.fromEntries(Object.entries(cake.specConfig).map(([key, rows]) => [key, rows.slice(0,1)]));

test('商品卡分开展示英文和口味，纯尺寸不再占用描述行，普通文案保持原样', () => {
  const copy = desc => menuCard({ ...cake, desc });
  assert.equal(copy('Guava Brûlée｜芭乐 · 布蕾').english, 'Guava Brûlée');
  assert.equal(copy('Guava Brûlée | 芭乐 · 布蕾').desc, '芭乐 · 布蕾');
  assert.equal(copy('草莓｜鲜奶').desc, '草莓｜鲜奶');
  assert.equal(copy('6寸 / 8寸 / 10寸').desc, '');
  assert.equal(copy('6寸').desc, '');
  assert.equal(copy('6寸鲜果蛋糕').desc, '6寸鲜果蛋糕');
});

test('只有所有规格都唯一时可直接加购，任一层夹心有选择时仍需选规格', () => {
  const card = specConfig => menuCard({ ...cake, specConfig });
  assert.ok(card(fixed).quickAdd);
  assert.equal(card(fixed).variablePrice, false);
  for (const key of Object.keys(fixed)) {
    const row = card({ ...fixed, [key]:cake.specConfig[key] });
    assert.equal(row.quickAdd, false, key);
    assert.equal(row.variablePrice, ['size','cream','packaging'].includes(key), key);
  }
  const broken = card({ ...fixed, filling2:[] });
  assert.equal(broken.quickAdd, false);
  assert.equal(broken.specConfig, null);
});

test('列表展示最低可选价格，有价差才标起，整数省略小数，保留真实分值', () => {
  const specConfig = { ...fixed, size:[{name:'大',priceDeltaCents:2500},{name:'小',priceDeltaCents:1000}] };
  const item = menuCard({ ...cake, priceCents:12345, specConfig });
  assert.equal(item.price, '133.45');
  assert.equal(item.priceCents, 12345);
  assert.equal(item.variablePrice, true);
  assert.equal(menuCard(cake).price, '298');
});

test('商家新建商品上架后点单页自动排版，按最新资料和规格刷新', async t => {
  const { createStore } = require('../preview/desktop/store');
  const { createMock } = require('../preview/mock');
  const { createCatalog } = require('../preview/mock/catalog');
  const { OFFERS } = require('../backend/club/benefitService/catalog');
  const store = createStore(require('../preview/demo-goods'));
  const mock = createMock({goods:store.goods,createCatalog,offers:OFFERS});
  const original = {wx:global.wx, Page:global.Page};
  const script = require.resolve('../miniprogram/pages/goods/goods');
  t.after(() => {
    delete require.cache[script];
    Object.assign(global,original);
  });
  let page;
  global.Page = definition => {
    page = { ...definition, data:structuredClone(definition.data), setData(data) { Object.assign(this.data,data); } };
  };
  global.wx = {cloud:{callFunction:async req => mock(req)}};
  delete require.cache[script];
  require(script);
  const imageUrl = 'data:image/jpeg;base64,' +
    require('node:fs').readFileSync(require.resolve('../miniprogram/image/brand/point-cover.jpg')).toString('base64');
  const product = {
    name:'青柠乳酪', priceCents:13200, imageUrl, detailImageUrls:[], category:'birthday',
    desc:'Lime Cheesecake｜青柠 · 乳酪', isRecommend:true, addonEnabled:false, addonPriceCents:null,
    specConfig:cake.specConfig
  };
  const [draft] = await store.mutate([{action:'create',product}]);
  const {goodsId, version} = draft.data;
  page.onLoad();
  await page.onShow();
  async function read() {
    await page.loadGoods();
    return page.data.filteredGoods.find(row => row.goodsId === goodsId);
  }
  assert.equal(await read(), undefined);
  const [published] = await store.mutate([{action:'setStatus',goodsId,expectedVersion:version,status:1}]);
  const card = await read();
  assert.equal(card.name, '青柠乳酪');
  assert.equal(card.english, 'Lime Cheesecake');
  assert.equal(card.desc, '青柠 · 乳酪');
  assert.ok(store.resolve(card.image) === imageUrl);
  assert.equal(card.price, '132');
  assert.equal(card.variablePrice, true);
  assert.equal(card.quickAdd, false);
  assert.match(page.data.pickupHint, /最快.*自提/);
  await store.mutate([{action:'update',goodsId,expectedVersion:published.data.version,
    product:{...product,desc:'青柠慕斯',priceCents:13250,specConfig:fixed}}]);
  const changed = await read();
  assert.equal(changed.english,'');
  assert.equal(changed.desc,'青柠慕斯');
  assert.equal(changed.price,'132.50');
  assert.equal(changed.quickAdd,true);
  page.onUnload();
});
