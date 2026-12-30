'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createStore} = require('../preview/desktop/store');
const {prepareHome,applyHome} = require('../preview/desktop/home');

test('顾客轮播保留当前页，海报被替换或移除时从第一张重新开始', () => {
  const value = createStore([]).decoration().published;
  const page = {data:{posters:[],currentImage:0}};
  prepareHome(page,value);
  assert.deepEqual(page.data.posters,value.posters);
  assert.notEqual(page.data.posters[0],value.posters[0]);
  page.data.currentImage = 2;
  prepareHome(page,value);
  assert.equal(page.data.currentImage,2);
  value.posters.splice(1);
  value.posters[0].src = 'data:image/webp;base64,YQ==';
  page.data.heroImageFailed = true;
  prepareHome(page,value);
  assert.equal(page.data.currentImage,0);
  assert.equal(page.data.heroImageFailed,false);
  assert.deepEqual(page.data.posters,value.posters);
});

function element() {
  return {
    attrs: {},
    style: {setProperty(key,value) { this[key] = value; }},
    setAttribute(key,value) { this.attrs[key] = value; },
    getAttribute(key) { return this.attrs[key]; },
    removeAttribute(key) { delete this.attrs[key]; },
    toggleAttribute(key,enabled) { if (enabled) this.attrs[key] = ''; else delete this.attrs[key]; }
  };
}

test('首页应用已发布的标志、主题、公告、显隐和排序，再次渲染后可完整恢复', async () => {
  const store = createStore([]);
  const {draft} = store.decoration();
  const published = store.published();
  draft.logo = 'data:image/webp;base64,YQ==';
  draft.theme = '#386354';
  draft.announcement = '今日营业 <下午茶>';
  draft.sections[1].visible = false;
  draft.sections.reverse();
  const styles = [];
  const nodes = {};
  const home = element();
  home.querySelector = key => nodes[key] ??= element();
  const doc = {
    querySelector:key => key === '.shop-page.home' ? home : null,
    getElementById:id => styles.find(el => el.id === id),
    createElement:element,
    head:{appendChild:node => styles.push(node)}
  };
  const render = () => applyHome(doc,store.published(),url => url);
  await store.saveDecor(draft,false);
  render();
  assert.equal(home.getAttribute('data-announcement'),undefined);
  await store.saveDecor(draft,true);
  render();
  assert.equal(home.getAttribute('data-announcement'),draft.announcement);
  assert.equal(home.style['--shop-accent'],draft.theme);
  assert.equal(nodes['.brand'].getAttribute('src'),draft.logo);
  assert.equal(nodes['.shortcuts'].style.display,'none');
  assert.deepEqual(['.store-panel','.lookbook','.contact','.shortcuts','.entry-row']
    .map(name => nodes[name].style.order),['2','3','4','5','6']);
  await store.saveDecor(published,true);
  render();
  assert.equal(styles.length,1);
  assert.equal(home.getAttribute('data-announcement'),undefined);
  assert.equal(home.getAttribute('data-custom-theme'),undefined);
  assert.equal(nodes['.brand'].getAttribute('src'),published.logo);
  assert.equal(nodes['.shortcuts'].style.display,'');
  assert.equal(nodes['.entry-row'].style.order,'2');
});
