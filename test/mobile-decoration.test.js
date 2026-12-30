'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../miniprogram/services/decoration-admin');
const { defaults, published, LINKS, STORAGE } = require('../miniprogram/utils/decoration');

const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });
const capability = (role = 'admin') => ({
  result: { success: true, data: { role, staffEnabled: !!role, canUseStaffWorkbench: !!role } }
});

function studio(t) {
  const previous = { Page: global.Page, wx: global.wx };
  const script = require.resolve('../miniprogram/pages/store-decoration/store-decoration');
  const dialogs = [], toasts = [], routes = [], store = new Map();
  let page;
  global.wx = {
    cloud: { callFunction: async () => capability() },
    getStorageSync: key => store.get(key),
    setStorageSync: (key, value) => store.set(key, value),
    showToast: ({ title }) => toasts.push(title),
    showModal: options => dialogs.push(options),
    switchTab: ({ url }) => routes.push(url)
  };
  global.Page = definition => {
    page = definition;
    page.setData = patch => {
      for (const [path, value] of Object.entries(patch)) {
        const parts = path.split('.');
        const key = parts.pop();
        parts.reduce((obj, part) => obj[part], page.data)[key] = value;
      }
    };
  };
  t.after(() => {
    delete require.cache[script];
    Object.assign(global, previous);
  });
  require(script);
  page.onLoad();
  return { page, client: global.wx, dialogs, routes, toasts, store,
    confirm: (confirm = true) => dialogs.shift().success({ confirm }) };
}

test('旧版首页、草稿和历史版本补齐新展示位，保留原有海报和资讯开关', () => {
  const { sections, posters } = defaults();
  sections.find(row => row.id === 'stories').visible = false;
  const legacy = { sections, posters: [{ id: 'old', title: '旧海报', src: posters[1].src }] };
  const state = admin.snapshot({ revision: 4, published: legacy, history: [{ at: 1, value: legacy }] });
  for (const value of [state.draft, state.published, state.history[0].value]) {
    assert.equal(value.slots.stories.visible, false);
    assert.deepEqual(value.posters, [{ ...legacy.posters[0], link: 'none' }]);
    assert.deepEqual(value.banners, defaults().banners);
    assert.deepEqual(admin.validate(value), value);
  }
  state.draft.posters[0].title = '新海报';
  assert.equal(state.published.posters[0].title, '旧海报');
  assert.equal(state.history[0].value.posters[0].title, '旧海报');
});

test('拒绝任意跳转、无效图文、重复海报、缺失分类和全部隐藏的首页', () => {
  for (const change of [
    d => { d.posters[0].link = 'https://example.com'; },
    d => { d.slots.stories.link = '/pages/staff-workbench/staff-workbench'; },
    d => { d.banners.kids.link = 'unknown'; },
    d => { d.slots.rewards.src = 'data:text/html;base64,YQ=='; },
    d => { d.slots.myCollection.title = '  '; },
    d => { d.slots.collection.cta = '过长'.repeat(7); },
    d => { d.banners.kids.visible = 'false'; },
    d => { delete d.banners.couple; },
    d => d.posters.push(d.posters[0]),
    d => d.sections.forEach(s => { s.visible = false; })
  ]) {
    const draft = defaults();
    change(draft);
    assert.throws(() => admin.validate(draft), /海报|展示位|区块/);
  }
});

test('拒绝过期版本，保存草稿不计入发布历史，发布后仅保留最近五版', () => {
  let state = admin.snapshot();
  for (let i = 1; i <= 7; i++) {
    const draft = { ...state.draft, announcement: String(i) };
    state = admin.updated(state, draft, false, state.revision);
    assert.throws(() => admin.updated(state, draft, true, state.revision - 1), /重新载入/);
    assert.notEqual(state.published.announcement, draft.announcement);
    state = admin.updated(state, draft, true, state.revision);
  }
  assert.equal(state.revision, 14);
  assert.deepEqual(state.history.map(h => h.value.announcement), ['6', '5', '4', '3', '2']);
});

test('手机跨页编辑并预览，草稿与历史版本都要确认发布才对顾客生效', async t => {
  const { page, client, confirm, dialogs, routes } = studio(t);
  await page.onShow();
  page.onOpen(event({ kind: 'poster', key: 0 }));
  page.onField(event({ field: 'title' }, '春季上新'));
  page.onApply();
  page.onMove(event({ kind: 'poster', index: '0', step: '1' }));
  page.onToggle(event({ kind: 'slot', key: 'stories' }));
  assert.equal(page.data.sections.find(s => s.id === 'stories').visible, false);
  page.onTab(event({ id: 'goods' }));
  page.onOpen(event({ kind: 'slot', key: 'collection' }));
  page.onField(event({ field: 'title' }, ' '));
  page.onApply();
  assert.match(page.data.editError, /标题/);
  page.onField(event({ field: 'title' }, '春季图鉴'));
  page.onLink(event({}, String(LINKS.findIndex(item => item.id === 'scores'))));
  page.onApply();
  page.onToggle(event({ kind: 'slot', key: 'rewards' }));
  page.onTab(event({ id: 'my' }));
  page.onOpen(event({ kind: 'slot', key: 'myCollection' }));
  assert.equal(page.data.hasCta, true);
  page.onField(event({ field: 'cta' }, '立即翻阅'));
  page.onApply();
  page.onPreview();
  await confirm();
  assert.deepEqual(routes, ['/pages/my/my']);
  assert.deepEqual(published(client), defaults());
  const draft = admin.read(client).draft;
  assert.equal(draft.posters[1].title, '春季上新');
  assert.equal(draft.slots.stories.visible, false);
  assert.equal(draft.slots.collection.title, '春季图鉴');
  assert.equal(draft.slots.collection.link, 'scores');
  assert.equal(draft.slots.rewards.visible, false);
  assert.equal(draft.slots.myCollection.cta, '立即翻阅');
  page.onHide();
  await page.onShow();
  page.onPublish();
  page.onPublish();
  assert.equal(dialogs.length, 1);
  await confirm();
  assert.deepEqual(published(client), draft);
  page.onHistory();
  page.onRestore(event({ index: '0' }));
  await confirm();
  assert.deepEqual(published(client), draft);
  page.onPublish();
  await confirm();
  assert.deepEqual(published(client), defaults());
});

test('分类横幅使用保存后的图片路径，并可切回跟随首件商品', async t => {
  const { page, client } = studio(t);
  client.chooseMedia = options => options.success({ tempFiles: [{ tempFilePath: 'tmp.jpg', size: 230 }] });
  client.getFileSystemManager = () => ({ saveFile: options => {
    assert.equal(options.tempFilePath, 'tmp.jpg');
    options.success({ savedFilePath: 'wxfile://store/kids.jpg' });
  } });
  await page.onShow();
  page.onTab(event({ id: 'goods' }));
  const open = () => page.onOpen(event({ kind: 'banner', key: 'kids' }));
  open();
  await page.onImage(event({ mode: 'edit' }));
  page.onApply();
  await page.onSave();
  assert.equal(admin.read(client).draft.banners.kids.src, 'wxfile://store/kids.jpg');
  open();
  page.onResetPicture();
  page.onApply();
  await page.onSave();
  assert.equal(admin.read(client).draft.banners.kids.src, '');
});

test('门店微信码在草稿发布和移除后由顾客发布版读取', async t => {
  const { page, client, confirm } = studio(t);
  client.chooseDecorationImage = async () => 'wxfile://store/wechat-contact.png';
  await page.onShow();
  assert.equal(page.data.wechatQr, '');
  await page.onImage(event({ mode: 'wechat' }));
  assert.equal(page.data.wechatQr, 'wxfile://store/wechat-contact.png');
  assert.equal(published(client).wechatQr, '');
  await page.onSave();
  assert.equal(admin.read(client).draft.wechatQr, 'wxfile://store/wechat-contact.png');
  page.onWechatReset();
  assert.equal(page.data.wechatQr, '');
  page.onPublish();
  await confirm();
  assert.equal(published(client).wechatQr, '');
});

test('无效微信码地址不会从旧版内容进入可见配置', () => {
  const legacy = { ...defaults(), wechatQr: 'javascript:alert(1)' };
  assert.equal(admin.validate(legacy).wechatQr, '');
  const valid = { ...defaults(), wechatQr: 'wxfile://store/original-qr.png' };
  assert.equal(admin.validate(valid).wechatQr, valid.wechatQr);
});

test('手机品牌资讯按布局实时预览，切换纯图片保留文案，未发布的样式不改变顾客页', async t => {
  const { page, client, confirm } = studio(t);
  const open = () => page.onOpen(event({ kind: 'slot', key: 'stories' }));
  const style = (field, value) => page.onStoryStyle(event({ field, value }));
  const original = defaults().slots.stories;
  client.chooseDecorationImage = async () => 'wxfile://store/stories.jpg';
  await page.onShow();
  open();
  style('layout', 'right');
  const mirrored = page.data.storySrc;
  assert.notEqual(mirrored, original.src);
  assert.equal(page.data.edit.src, original.src);
  await page.onImage(event({ mode: 'edit' }));
  assert.equal(page.data.storySrc, 'wxfile://store/stories.jpg');
  page.onResetPicture();
  assert.equal(page.data.storySrc, mirrored);
  page.onField(event({ field: 'title' }, '春日手记'));
  style('tone', 'light');
  style('layout', 'image');
  assert.equal(page.data.storySrc, original.src);
  style('tone', 'dark');
  style('layout', 'invalid');
  assert.equal(page.data.edit.layout, 'image');
  style('layout', 'right');
  assert.equal(page.data.edit.title, '春日手记');
  assert.equal(page.data.edit.tone, 'light');
  page.onApply();
  assert.equal(page.data.cards[0].src, mirrored);
  await page.onSave();
  const draft = admin.read(client).draft.slots.stories;
  assert.deepEqual(draft, { ...original, title: '春日手记', tone: 'light', layout: 'right' });
  assert.deepEqual(published(client).slots.stories, original);
  page.onPublish();
  await confirm();
  assert.deepEqual(published(client).slots.stories, draft);
  open();
  page.onField(event({ field: 'title' }, ''));
  page.onApply();
  assert.match(page.data.editError, /标题/);
  style('layout', 'image');
  page.onLink(event({}, LINKS.findIndex(link => link.id === 'goods')));
  page.onApply();
  await page.onSave();
  assert.deepEqual(admin.read(client).draft.slots.stories, { ...draft, layout: 'image', title: '', link: 'goods' });
});

test('相册选图先于页面重新显示完成，未保存的公告、标题和新图片仍可一起保存', async t => {
  const { page, client } = studio(t);
  let choose;
  client.chooseMedia = options => { choose = options; };
  client.getFileSystemManager = () => ({
    saveFile: options => options.success({ savedFilePath: 'wxfile://store/spring.jpg' })
  });
  await page.onShow();
  page.onAnnouncement(event({}, '周末上新'));
  page.onOpen(event({ kind: 'slot', key: 'stories' }));
  page.onField(event({ field: 'title' }, '春日手记'));
  const picking = page.onImage(event({ mode: 'edit' }));
  page.onHide();
  choose.success({ tempFiles: [{ tempFilePath: 'tmp.jpg', size: 240 }] });
  await picking;
  await page.onShow();
  assert.equal(page.data.sheet, 'edit');
  assert.equal(page.data.dirty, true);
  assert.equal(page.data.busy, false);
  page.onApply();
  await page.onSave();
  const draft = admin.read(client).draft;
  assert.equal(draft.announcement, '周末上新');
  assert.equal(draft.slots.stories.title, '春日手记');
  assert.equal(draft.slots.stories.src, 'wxfile://store/spring.jpg');
  page.onHide();
  assert.equal(page.data.authorized, false);
});

test('直接进入时先验权限，撤权后无法提交，旧请求和旧弹窗不能恢复受保护内容', async t => {
  const { page, client, store, confirm } = studio(t);
  let resolve;
  client.cloud.callFunction = () => new Promise(done => { resolve = done; });
  const late = page.onShow();
  page.onHide();
  client.cloud.callFunction = async () => capability(null);
  await page.onShow();
  resolve(capability());
  await late;
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.posters.length, 0);
  client.cloud.callFunction = async () => capability('super_admin');
  await page.onShow();
  assert.equal(page.data.authorized, true);
  page.onPublish();
  page.onHide();
  await page.onShow();
  await confirm();
  assert.equal(store.has(STORAGE), false);
  client.cloud.callFunction = async () => capability(null);
  await page.onSave();
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.cards.length, 0);
  assert.equal(store.has(STORAGE), false);
});

test('连点只提交一次，离开页面后过期保存结果不覆盖新编辑', async t => {
  const { page, client, toasts } = studio(t);
  let finish, writes = 0;
  client.writeDecoration = () => new Promise(resolve => { writes++; finish = resolve; });
  await page.onShow();
  const saving = page.onSave();
  await page.onSave();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 1);
  page.onHide();
  await page.onShow();
  page.onAnnouncement(event({}, '新编辑'));
  finish();
  await saving;
  assert.equal(page.data.announcement, '新编辑');
  assert.equal(page.data.dirty, true);
  assert.deepEqual(toasts, []);
});

test('图鉴旧默认入口更新名称，保留装修自定义文案、空按钮和其他跳转', () => {
  const value = defaults();
  const read = () => published({getPublishedDecoration:() => value}).slots.collection.cta;
  assert.equal(read(), '查看图鉴');
  value.slots.collection.cta = '翻开精选';
  assert.equal(read(), '查看图鉴');
  assert.equal(value.slots.collection.cta, '翻开精选');
  for (const label of ['我的收藏','']) {
    value.slots.collection.cta = label;
    assert.equal(read(), label);
  }
  Object.assign(value.slots.collection, {link:'stories',cta:'翻开精选'});
  assert.equal(read(), '翻开精选');
});
