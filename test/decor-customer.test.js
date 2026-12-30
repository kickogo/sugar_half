'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { defaults, STORAGE } = require('../miniprogram/utils/decoration');

const tap = link => ({ currentTarget: { dataset: { link } } });

function customer(t, name) {
  const state = { draft: defaults(), published: defaults() };
  const routes = [];
  const previous = { Page: global.Page, wx: global.wx };
  global.wx = {
    getStorageSync: key => key === STORAGE ? state : '',
    navigateTo: ({ url }) => routes.push('push ' + url),
    switchTab: ({ url }) => routes.push('tab ' + url),
    cloud: { callFunction: async () => ({ result: { success: true, data: [] } }) }
  };
  let page;
  global.Page = def => {
    page = { ...def, data: structuredClone(def.data), setData(update) { Object.assign(this.data, update); } };
  };
  const script = require.resolve('../miniprogram/pages/' + name + '/' + name);
  t.after(() => {
    if (page) page.onUnload();
    delete require.cache[script];
    Object.assign(global, previous);
  });
  require(script);
  return { page, state, routes };
}

test('首页只读取发布版，海报换序时保持当前项，隐藏的入口不出现在排序结果中', async t => {
  const { page, state, routes } = customer(t, 'index');
  const { draft } = state;
  draft.theme = '#386354';
  draft.announcement = '本周上新';
  draft.logo = '/image/brand/logo.png';
  draft.sections[1].visible = false;
  draft.sections.reverse();
  draft.posters[2].link = 'goods';
  draft.posters.reverse();
  Object.assign(draft.slots.stories, { title: '甜讯手记', cta: '阅读', link: 'stories' });
  await page.onShow();
  assert.equal(page.data.announcement, '');
  assert.equal(page.data.sections.length, 5);
  page.onPosterTap(tap(page.data.posters[0].link));
  assert.equal(page.data.currentImage, 1);
  page.onPosterChange({ detail: { current: 2 } });
  page.onHide();
  state.published = draft;
  await page.onShow();
  assert.equal(page.data.currentImage, 0);
  assert.equal(page.data.theme, draft.theme);
  assert.equal(page.data.logo, draft.logo);
  assert.equal(page.data.announcement, draft.announcement);
  assert.deepEqual(page.data.stories, draft.slots.stories);
  assert.deepEqual(page.data.sections.map(row => row.id), ['store', 'stories', 'contact', 'fulfillment']);
  page.onPosterTap(tap(page.data.posters[0].link));
  assert.equal(page.data.currentImage, 0);
  page.onDecorationTap(tap(page.data.stories.link));
  page.onDecorationTap(tap('none'));
  page.onDecorationTap(tap('/pages/staff-workbench/staff-workbench'));
  page.onHide();
  page.onDecorationTap(tap('goods'));
  assert.deepEqual(routes, ['tab /pages/goods/goods', 'push /pages/stories/stories']);
});

test('首页按状态栏和菜单胶囊留出导航空间，尺寸变化时重新计算', async t => {
  const { page } = customer(t, 'index');
  wx.getWindowInfo = () => ({ statusBarHeight: 47 });
  wx.getMenuButtonBoundingClientRect = () => ({ top: 53, height: 32 });
  await page.onShow();
  assert.equal(page.data.statusBar, 47);
  assert.equal(page.data.navHeight, 44);
  wx.getWindowInfo = () => ({ statusBarHeight: 24 });
  wx.getMenuButtonBoundingClientRect = () => ({ top: 32, height: 32 });
  page.onResize();
  assert.equal(page.data.statusBar, 24);
  assert.equal(page.data.navHeight, 48);
  wx.getMenuButtonBoundingClientRect = () => ({ top: 0, height: 0 });
  page.onResize();
  assert.equal(page.data.navHeight, 44);
});

test('首页跳过坏海报，保持其他海报的链接和配色，离页不处理错误，返回时重试', async t => {
  const { page, state, routes } = customer(t, 'index');
  const fail = id => page.onHeroImageError({ currentTarget: { dataset: { id } } });
  const [first, second, third] = state.published.posters;
  third.link = 'collection';
  await page.onShow();
  page.onIndicator({ currentTarget: { dataset: { index: 2 } } });
  fail(first.id);
  assert.equal(page.data.currentImage, 1);
  assert.equal(page.data.cover, '3');
  fail(first.id);
  assert.equal(page.data.posters.length, 2);
  page.onPosterTap(tap(page.data.posters[page.data.currentImage].link));
  assert.deepEqual(routes, ['push /pages/collection/collection']);
  page.onHide();
  fail(second.id);
  assert.equal(page.data.posters.length, 2);
  await page.onShow();
  assert.equal(page.data.currentImage, 2);
  fail(third.id);
  assert.equal(page.data.currentImage, 0);
  assert.equal(page.data.cover, '1');
  fail(first.id);
  assert.equal(page.data.cover, '2');
  assert.equal(page.data.heroImageFailed, false);
  fail(second.id);
  assert.equal(page.data.heroImageFailed, true);
  assert.equal(page.data.cover, '');
  assert.equal(state.published.posters.length, 3);
  page.onHide();
  first.src = '/image/goods/商品_08.jpg';
  await page.onShow();
  assert.equal(page.data.posters.length, 3);
  assert.equal(page.data.heroImageFailed, false);
  assert.equal(page.data.cover, '');
});

test('旧装修保留品牌资讯图文，内置图随版式切换，商家上传图始终按原地址展示', async t => {
  const { page, state } = customer(t, 'index');
  const item = state.published.slots.stories;
  delete item.layout;
  delete item.tone;
  item.title = '甜讯手记';
  const original = item.src;
  await page.onShow();
  assert.deepEqual(page.data.stories, { ...item, layout: 'left', tone: 'dark' });
  item.layout = 'right';
  item.tone = 'light';
  await page.onShow();
  assert.equal(item.src, original);
  assert.equal(page.data.stories.src, '/image/banners/stories-left.jpg');
  item.src = 'wxfile://store/season.jpg';
  await page.onShow();
  assert.deepEqual(page.data.stories, item);
});

test('旧版只保存首页时保留原海报和排序，为新增的品牌资讯自动补齐默认值', async t => {
  const { page, state } = customer(t, 'index');
  const { sections, slots } = defaults();
  const poster = { id: 'old', title: '旧版海报', src: '/image/brand/poster-2.jpg' };
  state.published = { sections: sections.reverse(), posters: [poster], announcement: '旧版公告' };
  await page.onShow();
  assert.deepEqual(page.data.posters, [{ ...poster, link: 'none' }]);
  assert.equal(page.data.announcement, '旧版公告');
  assert.deepEqual(page.data.sections, sections);
  assert.deepEqual(page.data.stories, slots.stories);
  assert.equal(state.published.slots, undefined);
});

test('点单页使用联动预览的发布版，分类横幅、图鉴与福利可分别调整', t => {
  const { page, state, routes } = customer(t, 'goods');
  const content = state.draft;
  content.slots.collection.visible = false;
  Object.assign(content.slots.rewards, { title: '本周福利', cta: '立即领取' });
  Object.assign(content.banners.birthday, {
    visible: true, title: '生日限定', src: '/image/brand/poster-1.jpg', link: 'scores'
  });
  content.banners.couple.visible = false;
  global.wx.getPublishedDecoration = () => content;
  page.onShow();
  assert.equal(page.data.collection.visible, false);
  assert.deepEqual(page.data.rewards, content.slots.rewards);
  assert.deepEqual(page.data.banners, content.banners);
  page.onDecorationTap(tap(page.data.banners.birthday.link));
  page.onDecorationTap(tap(page.data.rewards.link));
  assert.deepEqual(routes, ['push /pages/scores/scores', 'push /pages/gifts/gifts?view=welcome']);
});

test('我的轮播按当前内容保留位置，全部隐藏时清空轮播并保留订单中心', t => {
  const { page, state, routes } = customer(t, 'my');
  page.onLoad();
  page.onShow();
  assert.equal(page.data.promos.length, 3);
  page.onBanner({ detail: { current: 2 } });
  page.onHide();
  const { slots } = state.published;
  slots.myCollection.visible = false;
  Object.assign(slots.myRewards, { title: '新品推荐', link: 'collection', src: '/image/brand/poster-2.jpg' });
  page.onShow();
  assert.equal(page.data.bannerIndex, 1);
  assert.deepEqual(page.data.promos[1], { ...slots.myRewards, id: 'myRewards' });
  page.onDecorationTap(tap(page.data.promos[1].link));
  assert.deepEqual(routes, ['push /pages/collection/collection']);
  page.onHide();
  slots.myStories.visible = slots.myRewards.visible = false;
  page.onShow();
  assert.equal(page.data.bannerIndex, 0);
  assert.deepEqual(page.data.promos, []);
  page.onMenuTap({ currentTarget: { dataset: { id: '1' } } });
  assert.equal(routes.at(-1), 'push /pages/orders/orders');
});
