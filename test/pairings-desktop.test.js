'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mountPairings } = require('../preview/desktop/pairings');
const { defaultPairings, MAX_RULES } = require('../miniprogram/utils/cart-pairings');

class Element {
  children = [];
  attrs = {};
  value = '';
  appendChild(el) { this.children.push(el); }
  replaceChildren() { this.children = []; }
  setAttribute(key,value) { this.attrs[key] = value; }
  get all() { return [this,...this.children.flatMap(el => el.all)]; }
}

function mount(t, config = defaultPairings(), sharedStore) {
  const original = global.document;
  global.document = { createElement: () => new Element() };
  t.after(() => { if (original) global.document = original; else delete global.document; });
  const root = new Element();
  const actions = new Element();
  root.appendChild(actions);
  const rows = Array.from({length:8}, (_,i) => ({
    goodsId:'cake-'+i, name:'蛋糕'+i, status:1, category:'couple', priceCents:12800
  }));
  rows.push({...rows[0], goodsId:'off', status:0}, {...rows[0], goodsId:'archived', archived:true});
  const state = {version:2,config,names:{}};
  const calls = [], messages = [];
  const store = sharedStore || {
    products: () => rows,
    pairings: () => state,
    async savePairings(value,version) {
      calls.push({value,version});
      if (version !== state.version) throw new Error('推荐已更新');
      state.version++;
      state.config = value;
    }
  };
  const editor = mountPairings(root,actions,{
    store, image:v=>v, toast:msg=>messages.push(msg), preview:id=>messages.push(id)
  });
  const all = (cls, parent = root) => parent.all.filter(el => el.className?.split(' ').includes('pairing-'+cls));
  const find = (cls,i=0) => all(cls)[i];
  const change = (cls,value,i) => {
    const el = find(cls,i);
    el.value = value;
    (el.oninput || el.onchange)();
  };
  const click = (cls,i) => {
    const el = find(cls,i);
    assert.ok(el && !el.disabled, cls);
    return el.onclick();
  };
  return {editor,rows,state,find,all,change,click,calls,messages};
}

test('电脑端仅展示上架商品，支持翻页、搜索、条件去重和组内调整优先级', async t => {
  const {editor,state,find,all,change,click,calls,messages} = mount(t);
  assert.equal(all('entry').length,6);
  click('next');
  assert.equal(all('entry').length,2);
  change('search','蛋糕7');
  assert.equal(all('entry').length,1);
  change('category','birthday');
  click('add');
  assert.ok(find('add').disabled);
  change('search','CAKE-');
  change('category','');
  click('add');
  click('add',1);
  click('up',1);
  assert.ok(find('down',1).disabled);
  assert.ok(find('up',2).disabled);
  change('category','birthday');
  click('add',1);
  change('trigger','',3);
  assert.match(messages.at(-1),/相同条件/);
  assert.equal(find('trigger',3).value,'birthday');
  click('remove',3);
  change('limit','8');
  assert.equal(state.config.rules.length,0);
  assert.ok(editor.dirty() && find('preview').disabled);
  const first = click('save');
  assert.equal(editor.canLeave(),false);
  await find('save').onclick();
  await first;
  assert.deepEqual(calls,[{version:2,value:{enabled:true,limit:8,rules:[
    {goodsId:'cake-1',category:''}, {goodsId:'cake-0',category:''}, {goodsId:'cake-7',category:'birthday'}
  ]}}]);
  assert.equal(editor.dirty(),false);
  click('preview');
  assert.equal(messages.at(-1),'cart');
  click('enabled');
  await click('save');
  assert.equal(state.config.enabled,false);
  assert.equal(state.config.rules.length,3);
  assert.equal(calls[1].version,3);
});

test('电脑端收到外部版本时保留草稿，旧版本保存失败不覆盖，未编辑时自动刷新', async t => {
  const {editor,state,find,rows,click} = mount(t);
  state.config.limit = 5;
  state.version++;
  editor.refresh();
  assert.equal(find('limit').value,'5');
  click('add');
  rows[0].status = 0;
  state.version++;
  editor.refresh();
  assert.match(find('missing').textContent,/下架/);
  assert.match(find('error').textContent,/其他管理员/);
  await click('save');
  assert.equal(state.config.rules.length,0);
  assert.ok(editor.dirty());
  assert.equal(find('error').textContent,'推荐已更新');
  assert.equal(find('alert').hidden,false);
  click('remove');
  click('reload');
  assert.equal(find('alert').hidden,true);
  assert.equal(editor.dirty(),false);
});

test('达到规则上限后不能新增，移除后可以再添加', t => {
  const rules = Array.from({length:MAX_RULES}, (_,i) => ({goodsId:'old-'+i,category:''}));
  const {find,click} = mount(t,{...defaultPairings(),rules});
  assert.ok(find('add').disabled);
  click('remove');
  assert.equal(find('add').disabled,false);
});

test('商家预览中保存后立即影响购物车推荐，关闭后不影响首页商品', async t => {
  const { createStore } = require('../preview/desktop/store');
  const { createMock } = require('../preview/mock');
  const store = createStore(require('../preview/demo-goods'));
  const shop = createMock({ goods:store.goods, readPairings:store.pairings });
  const recommendations = scene => shop({name:'mp_getRecommendGoods',data:{scene}}).result.data.map(item=>item.goodsId);
  const homepage = recommendations();
  const { click,change } = mount(t,undefined,store);
  const [inCart] = shop({name:'mp_getCartList'}).result.data;
  const category = store.goods.find(item => item.goodsId === inCart.goodsId).category;
  const chosen = store.goods.find(item => !recommendations('cart').includes(item.goodsId) && item.goodsId !== inCart.goodsId);
  change('limit','1');
  change('category',category);
  change('search',chosen.goodsId);
  click('add');
  assert.notDeepEqual(recommendations('cart'), [chosen.goodsId]);
  await click('save');
  assert.deepEqual(recommendations('cart'), [chosen.goodsId]);
  click('enabled');
  await click('save');
  assert.deepEqual(recommendations('cart'), []);
  assert.deepEqual(recommendations(), homepage);
});
