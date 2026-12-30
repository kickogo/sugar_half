'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createBridge } = require('../preview/desktop/bridge');
const { createMock } = require('../preview/mock');
const { createCatalog } = require('../preview/mock/catalog');
const { defaultPairings, normalizePairings, rankPairings } = require('../miniprogram/utils/cart-pairings');
const seed = require('../preview/demo-goods');
const config = defaultPairings();
const rule = (goodsId,category = '') => ({goodsId,category});

test('规则数量、分类和重复项校验，不接受多余字段或客户端定价', () => {
  const rules = Array.from({length:30}, (_, i) => rule('p' + i));
  const full = {enabled:true,limit:8,rules};
  assert.deepEqual(normalizePairings(full),full);
  for (const bad of [
    {enabled:'true'}, {limit:0}, {limit:9}, {limit:2.5}, {rules:[...rules,rule('more')]},
    {rules:[rule('a'),rule('a')]}, {rules:[rule('a','all')]}, {rules:[rule('')]},
    {rules:[{...rule('b'),priceCents:2}]}, {rules:[null]}, {userId:'foreign'}
  ]) assert.throws(() => normalizePairings({...config,...bad}));
});

test('优先指定和命中分类，同款多次命中仅展示一次，未命中的分类限定不参与热销补位', () => {
  const goods = seed.map((row,i) => ({...row,goodsId:String(i)}));
  const rules = [rule('3','couple'), rule('7'), rule('0','kids'), rule('3','birthday')];
  const rank = (...ids) => rankPairings({
    goods,config:{...config,limit:8,rules},cart:ids.map(goodsId => ({goodsId}))
  }).map(item => item.goodsId);
  assert.deepEqual(rank('1').slice(0,2),['7','3']);
  assert.ok(!rank('1').includes('0'));
  assert.ok(!rank().includes('3'));
  assert.ok(!rank('1','7').includes('7'));
  assert.equal(rank('1','0').filter(id => id==='3').length,1);
  assert.ok(rank('4').includes('0'));
  goods[7].status = 0;
  goods[3].archived = true;
  assert.ok(!rank('1').some(id => ['7','3','1'].includes(id)));
});

test('常购按有效订单次数而非购买件数排序，同款多行不重复计分', () => {
  const goods = seed.map((row,i) => ({...row,goodsId:String(i)}));
  const order = (...ids) => ({status:'FINISHED',items:ids.map(goodsId=>({goodsId,quantity:99}))});
  const orders = [order('6'),order('0','0'),order('6'),{...order('0'),refundStatus:'REQUESTED'},{...order('0'),status:'PENDING_PAY'}];
  const results = rankPairings({goods,config,cart:[],orders});
  assert.deepEqual(results.map(item=>item.goodsId),['6','0','3']);
});

test('共享排名跳过测试支付、示例和未知模式订单，不占用二十笔常购名额', () => {
  const goods = seed.map((row, i) => ({ ...row, goodsId: String(i) }));
  const order = (goodsId, extra) => ({ status: 'PAID', items: [{ goodsId }], ...extra });
  const orders = [
    ...Array.from({ length: 20 }, () => order('0', { paymentMode: 'test' })),
    order('0', { demo: true }), order('0', { paymentMode: 'unknown' }),
    order('6', { paymentMode: 'production' }), order('6')
  ];
  assert.equal(rankPairings({ goods, config, cart: [], orders })[0].goodsId, '6');
});

test('商家预览里手机保存、电脑改序、顾客查看使用同一配置，旧版本不能覆盖，关闭后保留规则',async () => {
  const bridge = createBridge(seed);
  const store = bridge.store;
  const mock = createMock({goods:store.goods,createCatalog,readPairings:store.pairings});
  const send = async (name,data) => (await bridge.call({name:'mp_'+name,data},'normal',mock,()=>true)).result;
  const admin = (action,params) => send('catalogAdminService',{action,...params});
  const ids = async () => (await send('getRecommendGoods',{scene:'cart'})).data.map(item=>item.goodsId);
  const [first,,third] = store.goods;
  const rules = [rule(third.goodsId),rule(first.goodsId)];
  assert.equal((await admin('getPairings')).data.version,0);
  assert.equal((await admin('savePairings',{config:{...config,rules,limit:1},expectedVersion:0})).success,true);
  assert.deepEqual(await ids(),[third.goodsId]);
  const snapshot = store.pairings();
  snapshot.config.rules.reverse();
  assert.deepEqual(await ids(),[third.goodsId]);
  await store.savePairings(snapshot.config,1);
  assert.deepEqual(await ids(),[first.goodsId]);
  assert.equal((await admin('savePairings',{config,expectedVersion:1})).code,'VERSION_CONFLICT');
  await store.savePairings({...snapshot.config,enabled:false},2);
  assert.deepEqual(await ids(),[]);
  assert.deepEqual((await admin('getPairings')).data.config.rules,snapshot.config.rules);
});

test('手机独立离线包的管理配置生效，普通顾客不能修改搭配', () => {
  const goods = structuredClone(seed);
  const mock = createMock({goods,createCatalog});
  const request = {name:'mp_catalogAdminService',data:{action:'savePairings',expectedVersion:0,config:{...config,enabled:false}}};
  assert.ok(mock(request).result.success);
  assert.deepEqual(mock({name:'mp_getRecommendGoods',data:{scene:'cart'}}).result.data,[]);
  assert.throws(()=>createMock({goods})(request),/未配置模拟接口/);
});

test('预览购物车和结算同样先取前 20 款活动商品，失效规格不使范围外商品获得活动价', () => {
  const { OFFERS } = require('../backend/club/benefitService/catalog');
  const goods = Array.from({ length: 21 }, (_, i) => ({
    ...seed[0], goodsId: 'extra-' + i, addonEnabled: true, addonPriceCents: 500, buyCount: i
  }));
  goods[0].specConfig = null;
  const readPairings = () => ({config: {...config, rules: [rule('extra-20')]}});
  const mock = createMock({goods, offers: OFFERS, readPairings});
  const offers = mock({name: 'mp_orderService', data: {action: 'club.addons'}}).result.data.items;
  assert.equal(offers.length, 19);
  assert.equal(offers.at(-1).goodsId, 'extra-19');
  const [regular, promo] = mock({name: 'mp_getRecommendGoods', data: {scene: 'cart'}}).result.data;
  assert.equal(regular.goodsId, 'extra-20');
  assert.equal(regular.addonPriceCents, undefined);
  assert.equal(promo.goodsId, 'extra-19');
  assert.equal(promo.addonPriceCents, 500);
});
