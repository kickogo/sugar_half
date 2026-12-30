'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mountDecor } = require('../preview/desktop/decor');
const { createStore } = require('../preview/desktop/store');
const { normalize } = require('../miniprogram/utils/decoration');

// The editor needs only a small DOM surface. Exercise its real event handlers and store together.
class Element {
  children = [];
  dataset = {};
  style = { setProperty(key, value) { this[key] = value; } };
  attrs = {};
  appendChild(el) { this.children.push(el); el.parent = this; }
  replaceChildren(...children) { this.children = children; }
  remove() { this.parent.children = this.parent.children.filter(el => el !== this); }
  setAttribute(key, value) { this.attrs[key] = value; }
  showModal() {}
  close() { this.onclose?.(); }
  scrollIntoView() {}
  get all() { return [this, ...this.children.flatMap(el => el.all)]; }
  querySelector(selector) { return this.all.find(el => el.className?.split(' ').includes(selector.slice(1))); }
}

function editor(t) {
  const previous = global.document;
  global.document = {createElement: () => new Element()};
  t.after(() => { if (previous) global.document = previous; else delete global.document; });
  const root = new Element();
  const messages = [];
  const store = createStore([]);
  const previews = [];
  const open = () => mountDecor(root,{
    ...store, preview:page=>previews.push(page), toast: message => messages.push(message), image: src => src,
    readImage: async file => file.name.startsWith('/')?file.name:'/image/goods/'+file.name
  });
  open();
  const find = (name, parent = root) => parent.querySelector('.decor-' + name);
  const click = (name, parent) => find(name,parent).onclick();
  const type = (name, value, parent) => { const el = find(name,parent); el.value = value; el.oninput(); };
  const select = (name, value, parent) => { const el = find(name,parent); el.value = value; el.onchange(); };
  const by = (key,id) => root.all.find(el=>el.dataset[key]===id);
  return {store,find,click,type,select,by,open,messages,previews};
}

test('实时预览与草稿不改变顾客首页，确认发布后才生效，载入旧版仍需再次发布', async t => {
  const {store,find,click,type,open} = editor(t);
  const before = store.published();
  type('announcement','明日可预约');
  type('theme','#386354');
  click('down',find('section'));
  click('toggle');
  assert.equal(find('notice').textContent,'明日可预约');
  assert.equal(find('screen').style['--decor-theme'],'#386354');
  assert.equal(find('benefits'),undefined);
  await click('save');
  open();
  assert.equal(find('announcement').value,'明日可预约');
  assert.equal(find('status').textContent,'草稿已保存');
  click('publish');
  assert.deepEqual(store.published(),before);
  await click('confirm');
  assert.equal(store.published().announcement,'明日可预约');
  assert.deepEqual(store.published().sections[0],{id:'benefits',visible:false});
  click('history');
  click('restore');
  assert.equal(find('announcement').value,before.announcement);
  assert.equal(store.published().announcement,'明日可预约');
  click('publish');
  await click('confirm');
  assert.deepEqual(store.published(),normalize(before));
});

test('海报与标志支持上传，海报可排序，超量上传和缺少标题时保留上次保存内容', async t => {
  const {store,find,click,type,messages} = editor(t);
  async function upload(name, ...files) {
    const input = find('upload-' + name);
    input.files = files.map(name => ({name}));
    await input.onchange();
  }
  await upload('logo','标志.png');
  await upload('posters','草莓.jpg','抹茶.jpg');
  assert.equal(find('phone-logo').src,'/image/goods/标志.png');
  assert.equal(find('hero-photo').src,'/image/goods/草莓.jpg');
  click('down',find('poster'));
  await click('save');
  const draft = store.decoration().draft;
  assert.equal(draft.posters[0].src,store.published().posters[1].src);
  assert.equal(draft.posters.at(-1).title,'抹茶');
  await upload('posters','1.jpg','2.jpg','3.jpg','4.jpg');
  assert.match(messages.at(-1),/最多展示/);
  type('poster-title','   ');
  await click('save');
  assert.match(messages.at(-1),/补全海报名称/);
  assert.deepEqual(store.decoration().draft,draft);
});

test('保留最后一张海报和一个可见区块，防止误操作造成首页空白', t => {
  const {store,find,click,messages} = editor(t);
  for (let i = 1; i < store.published().posters.length; i++) click('remove');
  assert.equal(find('remove').disabled,true);
  for (const {id} of store.published().sections) {
    const section = find('tools').all.find(el => el.dataset.id === id);
    click('toggle',section);
  }
  assert.match(messages.at(-1),/至少保留/);
  assert.ok(find('sample'));
});

test('电脑装修按页独立设置图鉴和领券位，预览跟随当前页面，整店发布后生效',async t=>{
  const {store,find,click,type,select,by,open,previews}=editor(t);
  const before=structuredClone(store.published());
  assert.equal(find('news-cta'),undefined);
  assert.equal(find('news-copy').textContent,before.slots.stories.caption);
  type('slot-caption','',by('slot','stories'));
  assert.equal(find('news-copy'),undefined);
  type('slot-title','夏日资讯',by('slot','stories'));
  type('slot-cta','本周故事',by('slot','stories'));
  assert.equal(find('news-cta').textContent,'本周故事');
  select('poster-link','collection');
  by('decorPage','goods').onclick();
  type('slot-title','限定图鉴',by('slot','collection'));
  type('slot-cta','查看本季',by('slot','collection'));
  select('link','stories',by('slot','collection'));
  click('toggle',by('slot','rewards'));
  assert.equal(find('spot-title').textContent,'限定图鉴');
  assert.equal(find('rewards'),undefined);
  by('decorPage','my').onclick();
  type('slot-title','我的图鉴',by('slot','myCollection'));
  type('slot-caption','Summer',by('slot','myCollection'));
  type('slot-cta','敬请期待',by('slot','myCollection'));
  select('link','none',by('slot','myCollection'));
  assert.equal(find('my-caption').textContent,'Summer');
  assert.equal(find('my-title').textContent,'我的图鉴');
  assert.equal(find('my-cta').textContent,'敬请期待');
  await click('save');
  click('preview');
  assert.deepEqual(previews,['my']);
  assert.deepEqual(store.published(),before);
  open();
  assert.equal(find('news-title').textContent,'夏日资讯');
  click('publish');
  await click('confirm');
  const {slots,posters}=store.published();
  assert.equal(posters[0].link,'collection');
  assert.equal(slots.collection.title,'限定图鉴');
  assert.equal(slots.collection.link,'stories');
  assert.equal(slots.collection.cta,'查看本季');
  assert.equal(slots.rewards.visible,false);
  assert.equal(slots.myCollection.title,'我的图鉴');
  assert.equal(slots.myCollection.cta,'敬请期待');
  assert.equal(slots.stories.cta,'本周故事');
});

test('品牌资讯可以从首页或预览直接编辑，版式、颜色、图片和跳转一起保存',async t=>{
  const {store,find,click,type,select,by,open}=editor(t);
  const slot=()=>by('slot','stories');
  const initial=store.published().slots.stories;
  let visits=0;
  slot().scrollIntoView=()=>visits++;
  click('story-jump');
  click('stories');
  assert.equal(visits,2);
  type('slot-title','樱桃手记',slot());
  by('layout','right').onclick();
  by('tone','light').onclick();
  assert.equal(find('stories').dataset.layout,'right');
  assert.equal(find('stories').dataset.tone,'light');
  assert.notEqual(find('news-image').src,initial.src);
  await click('save');
  assert.equal(store.decoration().draft.slots.stories.src,initial.src);
  open();
  assert.equal(by('layout','right').attrs['aria-pressed'],'true');
  assert.equal(by('tone','light').attrs['aria-pressed'],'true');
  const input=find('upload-slot',slot());
  input.files=[{name:'春日横幅.jpg'}];
  await input.onchange();
  assert.equal(find('news-image').src,'/image/goods/春日横幅.jpg');
  by('layout','image').onclick();
  assert.equal(find('story-fields').hidden,true);
  assert.equal(find('news-text'),undefined);
  select('link','collection',slot());
  assert.deepEqual(store.published().slots.stories,initial);
  click('publish');
  await click('confirm');
  assert.deepEqual(store.published().slots.stories,{
    ...initial,title:'樱桃手记',src:'/image/goods/春日横幅.jpg',layout:'image',tone:'light',link:'collection'
  });
  by('layout','left').onclick();
  assert.equal(find('news-title').textContent,'樱桃手记');
  assert.equal(find('story-fields').hidden,false);
  type('slot-title','',slot());
  by('layout','image').onclick();
  await click('save');
  assert.equal(store.decoration().draft.slots.stories.title,'');
  by('decorPage','my').onclick();
  assert.equal(find('story-jump').hidden,true);
});

test('分类图和海报独立，上传、自定义标题、隐藏、恢复默认与发布历史可用',async t=>{
  const {store,find,click,type,select,by}=editor(t);
  by('decorPage','goods').onclick();
  by('category','celebration').onclick();
  const target=()=>by('slot','celebration');
  const input=find('upload-slot',target());
  input.files=[{name:'/image/goods/商品_07.jpg'}];
  await input.onchange();
  type('slot-title','节日鲜果',target());
  select('link','scores',target());
  assert.equal(find('banner-image').src,'/image/goods/商品_07.jpg');
  assert.equal(find('banner-title').textContent,'节日鲜果');
  click('toggle',target());
  assert.equal(find('banner-image'),undefined);
  click('publish');
  await click('confirm');
  const banner=store.published().banners.celebration;
  assert.deepEqual(banner,{src:'/image/goods/商品_07.jpg',link:'scores',visible:false,title:'节日鲜果'});
  click('default-image',target());
  await click('save');
  assert.equal(store.decoration().draft.banners.celebration.src,'');
  assert.equal(store.published().banners.celebration.src,banner.src);
  click('history');
  click('restore');
  assert.equal(find('slot-title',target()).value,'');
  assert.equal(find('toggle',target()).attrs['aria-checked'],'true');
});

test('电脑装修的门店卡精简为图鉴和添加微信两项入口', t => {
  const {find,click,by} = editor(t);
  const section = by('id','store');
  assert.match(find('store-hours').textContent, /营业时间/);
  assert.ok(find('store-address').textContent);
  assert.equal(find('store-art').src, '/image/brand/home-store.png');
  assert.deepEqual(find('links').children.map(child => find('store-label',child).textContent),
    ['蛋糕图鉴','添加微信']);
  assert.equal(find('store-icon',find('links').children[1]).src,'/image/controls/wechat.png');
  assert.equal(typeof find('links').children[1].onclick,'function');
  click('toggle',section);
  assert.equal(find('store'), undefined);
  click('toggle',by('id','store'));
  assert.ok(find('store'));
});

test('电脑端可上传、发布并预览门店二维码，再单独移除配置', async t => {
  const {store,find,click} = editor(t);
  const uploadInput=find('upload-wechat');
  uploadInput.files=[{name:'wechat-card.png',type:'image/png',size:200}];
  await uploadInput.onchange();
  assert.equal(store.decoration().draft.wechatQr,'');
  await click('save');
  assert.equal(store.decoration().draft.wechatQr,'/image/goods/wechat-card.png');
  assert.ok(find('wechat-preview'));
  assert.equal(find('wechat-hint').textContent.includes('本人微信名片'),true);
  click('store-wechat',find('store'));
  assert.equal(find('qr-image').src,'/image/goods/wechat-card.png');
  click('cancel',find('qr-dialog'));
  click('publish');
  await click('confirm');
  assert.equal(store.published().wechatQr,'/image/goods/wechat-card.png');
  click('wechat-remove');
  await click('save');
  assert.equal(store.decoration().draft.wechatQr,'');
  assert.equal(store.published().wechatQr,'/image/goods/wechat-card.png');
});
