'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { setImmediate: settle } = require('node:timers/promises');
const { normalizeGoods, parseQuery, encodeCursor } = require('../cloudfunctions/getGoodsList/core');
const { goods } = require('../config/goods_data.json');

const items = goods.map((row, i) => normalizeGoods({ ...row, _id:'cake-' + i }));
const tap = dataset => ({ currentTarget: { dataset } });
const ok = data => ({ result:{ success:true, data } });
const list = (rows, nextCursor = null) => ok({ items:rows, nextCursor, hasMore:!!nextCursor });
const root = path.resolve(__dirname, '../miniprogram/pages');

function album(goodsIds = [], claimed = false) {
  return ok({
    goodsIds, scores:claimed ? 110 : 10,
    milestones:[{threshold:3, points:100, claimed}, {threshold:5, points:200, claimed:false}]
  });
}

function mountAlbum(t, benefit, goods = () => list(items)) {
  const requests = [];
  const toasts = [];
  const page = mount(t, 'collection', {
    showToast:({ title }) => toasts.push(title),
    cloud:{ async callFunction({name, data}) {
      if (name === 'mp_getGoodsList') return goods(data);
      assert.equal(name, 'mp_benefitService');
      requests.push(data);
      return benefit(data);
    } }
  });
  return { page, requests, toasts };
}

function mount(t, name, wx) {
  const script = require.resolve(path.join(root, name, name));
  const original = { Page:global.Page, wx:global.wx };
  let page;
  global.wx = wx;
  global.Page = def => {
    page = { ...def, data:structuredClone(def.data), setData(patch) { Object.assign(this.data, patch); } };
  };
  delete require.cache[script];
  require(script);
  t.after(() => {
    if (page.onUnload) page.onUnload();
    delete require.cache[script];
    Object.assign(global, original);
  });
  return page;
}

test('首页各入口按新版底栏跳转，轮播切换，离开后忽略旧门店和角标', async t => {
  const pending = Promise.withResolvers();
  const routes = [];
  const page = mount(t, 'index', {
    cloud:{ callFunction:({ name }) => name === 'mp_getCartList' ? pending.promise : Promise.resolve(ok({ config:{ version:1, name:'门店' } })) },
    navigateTo:({url}) => routes.push('push ' + url), switchTab:({url}) => routes.push('tab ' + url)
  });
  const load = page.onShow();
  page.onIndicator(tap({ index:2 }));
  assert.equal(page.data.currentImage, 2);
  page.onOpenCollection();
  page.onService();
  page.onStores();
  page.onGift();
  page.onWelcome();
  page.goToCart();
  page.goToScores();
  page.onNotice();
  assert.deepEqual(routes, [
    'push /pages/collection/collection', 'push /pages/stories/stories?view=service', 'push /pages/stores/stores',
    'push /pages/gifts/gifts?view=redeem', 'push /pages/gifts/gifts?view=welcome',
    'tab /pages/cart/cart', 'push /pages/scores/scores', 'push /pages/order-notice/order-notice'
  ]);
  const home = fs.readFileSync(path.join(root, 'index/index.wxml'), 'utf8');
  assert.doesNotMatch(home, /我的订单|订单中心/);
  page.onHide();
  pending.resolve(ok([{ quantity:2 }]));
  await load;
  assert.equal(page.data.cartCount, 0);
  assert.equal(page.data.store, null);
});

test('图鉴的购物车按钮直接切换到底栏购物车', t => {
  const routes = [];
  const page = mount(t, 'collection', { switchTab: ({ url }) => routes.push(url) });
  page.onOpenCart();
  assert.deepEqual(routes, ['/pages/cart/cart']);
});

test('点单原生滚动高亮不改变服务端分页，点分类和返回全部均重新请求', async t => {
  const queries = [];
  const cursor = encodeCursor({ _id:items[0].goodsId, buyCount:items[0].buyCount });
  const page = mount(t, 'goods', {
    createSelectorQuery:() => {
      const request = {
        select:() => request, selectAll:() => request, boundingClientRect() {},
        exec(done) { done([{ top:120 }, [{ top:105, dataset:{ anchor:'birthday' } }, { top:301, dataset:{ anchor:'couple' } }]]); }
      };
      return request;
    },
    cloud:{ async callFunction({name, data}) {
      assert.equal(name, 'mp_getGoodsList');
      const query = parseQuery(data);
      queries.push(query);
      if (query.category) return list(items.filter(row => row.category === query.category));
      if (query.cursor) return list([items[0], items[1]]);
      return list([items[0]], cursor);
    } }
  });
  page.onLoad();
  await settle();
  page.onGoodsScroll({ detail:{ scrollTop:130 } });
  assert.equal(page.data.activeCategory, 'birthday');
  await page.onLoadMore();
  assert.equal(queries[1].category, '');
  assert.equal(queries[1].cursor.goodsId, items[0].goodsId);
  assert.deepEqual(page.data.filteredGoods.map(g => g.goodsId), ['cake-0', 'cake-1']);
  await page.onCategoryTap(tap({ id:'couple' }));
  assert.equal(queries.at(-1).category, 'couple');
  assert.equal(queries.at(-1).cursor, null);
  assert.ok(page.data.filteredGoods.length && page.data.filteredGoods.every(g => g.category === 'couple'));
  await page.onCategoryTap(tap({ id:'all' }));
  assert.equal(queries.at(-1).category, '');
  assert.equal(page.data.activeCategory, 'all');
});

test('点单快速加购锁定规格操作、更新底栏角标且不带客户端金额', async t => {
  const fixed = { ...items[0], specConfig:Object.fromEntries(
    Object.entries(items[0].specConfig).map(([key,options]) => [key,options.slice(0,1)])
  ) };
  const pending = Promise.withResolvers();
  const writes = [];
  const badges = [];
  const page = mount(t, 'goods', { showToast() {}, setTabBarBadge:badge => badges.push(badge), cloud:{ async callFunction({name, data}) {
    if (name === 'mp_getGoodsList') return list([fixed]);
    if (name === 'mp_getCartList') return ok([{ quantity:2 }]);
    assert.equal(name, 'mp_syncCart');
    writes.push(data);
    return pending.promise;
  } } });
  page.onLoad();
  await settle();
  const event = tap({ id:'cake-0' });
  const adding = page.onQuickAdd(event);
  await page.onQuickAdd(event);
  page.onCartIconTap(event);
  assert.equal(page.data.showSpecPopup, false);
  assert.equal(writes.length, 1);
  assert.deepEqual(Object.keys(writes[0].items[0]).sort(), ['goodsId', 'quantity', 'spec']);
  pending.resolve(ok({ cartItemId:'cart-1' }));
  await adding;
  await settle();
  assert.equal(page.data.cartCount, 2);
  assert.deepEqual(badges, [{ index:3, text:'2' }]);
  page.onCartIconTap(event);
  assert.equal(page.data.showSpecPopup, true);
  assert.equal(page.data.currentItem.goodsId, 'cake-0');
  assert.equal(page.data.totalPriceCents, items[0].priceCents);
});

test('图鉴按游标分页、按已加载价格排序，搜索替换旧结果并保留原商品标识', async t => {
  const requests = [];
  const pending = Promise.withResolvers();
  const routes = [];
  const page = mount(t, 'collection', {
    navigateTo:({url}) => routes.push(url),
    cloud:{ async callFunction({name, data}) {
      if (name === 'mp_benefitService') return album();
      assert.equal(name, 'mp_getGoodsList');
      requests.push(data);
      if (data.keyword) return list([items[3]]);
      if (data.cursor === 'later') return pending.promise;
      if (data.cursor) return list([items[0], items[2]], 'later');
      return list([items[0], items[1]], 'next');
    } }
  });
  await page.onShow();
  await page.loadMore();
  page.onSortPick({ detail:{ value:'2' } });
  assert.deepEqual(page.data.cards.map(row => row.goodsId), ['cake-2', 'cake-0', 'cake-1']);
  page.onSortPick({ detail:{ value:'3' } });
  assert.deepEqual(page.data.cards.map(row => row.goodsId), ['cake-1', 'cake-0', 'cake-2']);
  const older = page.loadMore();
  page.onSearch({ detail:{ value:'芒果' } });
  await page.onSubmitSearch();
  pending.resolve(list([items[4]]));
  await older;
  assert.equal(requests.at(-1).keyword, '芒果');
  assert.equal(requests.at(-1).cursor, undefined);
  assert.deepEqual(page.data.cards.map(row => row.goodsId), ['cake-3']);
  page.onChooseCake(tap({ goodsId:'cake-3' }));
  assert.deepEqual(routes, ['/pages/goods-detail/goods-detail?id=cake-3']);
});

test('图鉴去重计数包含历史下架商品，状态筛选、分页、搜索不影响进度', async t => {
  const { page, requests } = mountAlbum(t,
    () => album(['cake-0','cake-0','cake-2','retired']),
    ({keyword,cursor}) => keyword ? list([items[1]]) : cursor ? list([items[2]]) : list(items.slice(0,2),'next'));
  await page.onShow();
  assert.equal(page.data.progress.count, 3);
  assert.deepEqual(page.data.progress.rewards.map(row => row.ready), [true, false]);
  page.onFilter(tap({filter:'lit'}));
  assert.deepEqual(page.data.cards.map(row => row.goodsId), ['cake-0']);
  await page.loadMore();
  assert.deepEqual(page.data.cards.map(row => row.goodsId), ['cake-0','cake-2']);
  page.onFilter(tap({filter:'unlit'}));
  assert.deepEqual(page.data.cards.map(row => row.goodsId), ['cake-1']);
  page.onSearch({detail:{value:'蓝莓'}});
  await page.onSubmitSearch();
  page.onFilter(tap({filter:'lit'}));
  assert.deepEqual(page.data.cards, []);
  assert.equal(page.data.progress.count, 3);
  assert.deepEqual(requests, [{action:'club.collection'}]);
});

test('图鉴只提交可领取档位和请求号，连点及已领状态都不会重复写入', async t => {
  const ids = ['cake-0','cake-1','cake-2'];
  const pending = Promise.withResolvers();
  const { page, requests, toasts } = mountAlbum(t, data => data.action === 'club.collection' ? album(ids) : pending.promise);
  await page.onShow();
  await page.onClaim(tap({threshold:5}));
  const event = tap({threshold:'3', points:9000});
  const claim = page.onClaim(event);
  await page.onClaim(event);
  assert.equal(page.data.claiming, 3);
  assert.equal(requests.length, 2);
  assert.match(requests[1].requestId, /^club-/);
  assert.deepEqual(requests[1], {action:'club.claimCollection',threshold:3,requestId:requests[1].requestId});
  const response = album(ids, true);
  response.result.data.awarded = 100;
  pending.resolve(response);
  await claim;
  await page.onClaim(event);
  assert.equal(requests.length, 2);
  assert.equal(page.data.claiming, 0);
  assert.equal(page.data.progress.scores, 110);
  assert.equal(page.data.progress.rewards[0].label, '已领取');
  assert.match(page.data.progress.hint, /再点亮 2 款/);
  assert.deepEqual(toasts, ['已领取 100 积分']);
});

test('图鉴进度损坏不冒充未购买，商品仍可查看，重试与返回可恢复', async t => {
  const slow = Promise.withResolvers();
  const responses = [ok({}), album(['cake-1']), slow.promise, album(['cake-2'])];
  const { page } = mountAlbum(t, () => responses.shift());
  await page.onShow();
  assert.equal(page.data.progressStatus, 'error');
  assert.equal(page.data.progress, null);
  page.onFilter(tap({filter:'unlit'}));
  assert.equal(page.data.filter, 'all');
  assert.equal(page.data.cards.length, items.length);
  await page.loadProgress();
  assert.equal(page.data.progress.count, 1);
  page.onHide();
  const previous = page.onShow();
  page.onHide();
  await page.onShow();
  slow.resolve(album([]));
  await previous;
  assert.deepEqual(page.data.cards.filter(row => row.lit).map(row => row.goodsId), ['cake-2']);
});

test('图鉴领取响应丢失时只复查状态，不重试发奖', async t => {
  const ids = ['cake-0','cake-1','cake-2'];
  let received = false;
  const { page, requests } = mountAlbum(t, data => {
    if (data.action === 'club.collection') return album(ids, received);
    received = true;
    throw new Error('timeout');
  });
  await page.onShow();
  await page.onClaim(tap({threshold:3}));
  assert.deepEqual(requests.map(r => r.action), ['club.collection','club.claimCollection','club.collection']);
  assert.ok(page.data.progress.rewards[0].claimed);
  assert.equal(page.data.claiming, 0);
});

test('图鉴领取时离开再返回，先等领取结束再刷新，忽略旧页面的通知与余额', async t => {
  const pending = Promise.withResolvers();
  const ids = ['cake-0','cake-1','cake-2'];
  let reads = 0;
  const { page, requests, toasts } = mountAlbum(t, data =>
    data.action === 'club.collection' ? album(ids, ++reads > 1) : pending.promise);
  await page.onShow();
  const claim = page.onClaim(tap({threshold:3}));
  page.onHide();
  const visit = page.onShow();
  await page.onClaim(tap({threshold:3}));
  assert.equal(requests.length, 2);
  pending.resolve(album(ids));
  await Promise.all([claim, visit]);
  assert.equal(requests.length, 3);
  assert.equal(page.data.progress.scores, 110);
  assert.equal(page.data.claiming, 0);
  assert.deepEqual(toasts, []);
});

test('门店导航只用公开坐标，坐标缺失只展示门店地址', async t => {
  let coordinates = null;
  const calls = [];
  const page = mount(t, 'stores', {
    cloud:{ async callFunction({name, data}) {
      assert.equal(name, 'mp_storeConfigService');
      assert.deepEqual(data, { action:'getPublic' });
      return ok({ config:{ name:'木渎店', version:1, address:'花样城', businessHours:{ open:'09:00', close:'20:00' }, coordinates } });
    } },
    showModal:opts => calls.push(opts.content), openLocation:opts => calls.push([opts.latitude, opts.longitude])
  });
  await page.onShow();
  page.locate();
  page.onSearch({ detail:{ value:'其他' } });
  assert.equal(page.data.matched, false);
  page.clearSearch();
  coordinates = { latitude:31, longitude:120 };
  await page.onShow();
  page.locate();
  assert.deepEqual(calls, ['花样城', [31, 120]]);
});

test('团购需求仅在顾客主动操作时复制，客服使用微信原生会话', t => {
  const calls = [];
  const page = mount(t, 'stories', {
    setNavigationBarTitle() {}, showToast() {}, setClipboardData:({ data }) => calls.push(data)
  });
  page.onLoad({ view:'service' });
  page.onShow();
  page.createTicket();
  assert.equal(page.data.ticket, null);
  page.peopleInput({ detail:{ value:'12' } });
  page.needsInput({ detail:{ value:'周五奶油蛋糕' } });
  page.createTicket();
  assert.deepEqual(calls, []);
  page.copyTicket();
  assert.deepEqual(calls, ['企业团购\n12 人\n周五奶油蛋糕']);
  page.editTicket();
  assert.equal(page.data.needs, '周五奶油蛋糕');
  const markup = fs.readFileSync(path.join(root, 'stories/stories.wxml'), 'utf8');
  assert.doesNotMatch(markup, /open-type="contact"/);
  assert.match(markup, /onShopContact/);
  assert.doesNotMatch(markup, /demo-matrix/);
});

test('切走再返回时保留加购锁，旧立即购买完成后只读刷新，不能跳转或重复写入', async t => {
  const pending = Promise.withResolvers();
  const writes = [];
  const routes = [];
  let requests = 0;
  const page = mount(t, 'goods', {
    showToast() {}, navigateTo:({ url }) => routes.push(url),
    cloud:{ async callFunction({name, data}) {
      if (name === 'mp_getGoodsList') return list(items);
      if (name === 'mp_getCartList') return ok([{ quantity:++requests }]);
      if (name === 'mp_orderService' && data.action === 'getConfig') return ok({store:{name:'门店'},rules:{hours:'10:00-20:00'}});
      writes.push(data);
      return pending.promise;
    } }
  });
  page.onLoad();
  await settle();
  const event = tap({ id:'cake-0' });
  page.onCartIconTap(event);
  const buying = page.onBuyNow();
  page.onHide();
  page.onShow();
  await page.onQuickAdd(event);
  pending.resolve(ok({ cartItemId:'selected' }));
  assert.equal(await buying, false);
  await settle();
  assert.deepEqual(routes, []);
  assert.equal(writes.length, 1);
  assert.equal(page.data.submittingAction, '');
  assert.equal(page.data.cartCount, 2);
});

test('图鉴首次失败可重试，分页失败保留已有商品及游标', async t => {
  let turn = 0;
  const page = mount(t, 'collection', { cloud:{ async callFunction({name,data}) {
    if (name === 'mp_benefitService') return album();
    turn++;
    if (turn === 1 || turn === 3) throw new Error('网络异常');
    if (turn === 2) return list([items[0]], 'after-one');
    assert.equal(data.cursor, 'after-one');
    return list([items[1]]);
  } } });
  await page.onShow();
  assert.equal(page.data.failed, true);
  await page.loadSelection();
  assert.equal(page.data.failed, false);
  await page.loadMore();
  assert.equal(page.data.moreError, true);
  assert.equal(page.data.cards.length, 1);
  await page.onReachBottom();
  assert.equal(turn, 3);
  await page.loadMore();
  assert.equal(page.data.cards.length, 2);
  assert.equal(page.data.hasMore, false);
});

test('品牌手记可关注、点赞、保存本次留言，离开后丢弃旧确认框回调', t => {
  let modal;
  const page = mount(t, 'stories', { setNavigationBarTitle() {}, showModal:options => { modal = options; }, showToast() {} });
  page.onLoad({ article:'0' });
  page.onShow();
  page.follow();
  page.like();
  page.toggleSummary();
  assert.ok(page.data.following && page.data.liked && page.data.summaryOpen);
  page.comment();
  modal.success({ confirm:true, content:' 测试留言 ' });
  page.comment();
  page.onHide();
  modal.success({ confirm:true, content:'过期操作' });
  assert.deepEqual(page.data.comments.map(c => c.text), ['测试留言']);
});

function catalogTabs(t, requestList) {
  const original = { Page:global.Page, wx:global.wx };
  const changes = [];
  const wx = {
    switchTab(opts) { changes.push(opts); },
    showToast() {},
    cloud:{ async callFunction({ name, data }) {
      if (name === 'mp_getGoodsList') return requestList(data);
      if (name === 'mp_benefitService') return album();
      if (name === 'mp_getCartList') return ok([]);
      if (name === 'mp_orderService' && data.action === 'getConfig') return ok({store:{name:'花样城店'},rules:{hours:'10:00-20:00'}});
      if (name === 'mp_storeConfigService') {
        return ok({ config:{ version:1, name:'花样城店', businessHours:{ open:'10:00', close:'20:00' } } });
      }
      throw new Error('未预期请求 ' + name);
    } }
  };
  const menu = mount(t, 'goods', wx);
  const book = mount(t, 'collection', wx);
  t.after(() => Object.assign(global, original));
  return { menu, book, changes };
}

test('图鉴查看全部只重置一次复用的点单页，合并未完成的重载，后续普通返回保留筛选', async t => {
  const calls = [];
  const previous = Promise.withResolvers();
  const { menu, book, changes } = catalogTabs(t, data => {
    calls.push(parseQuery(data));
    return data.category === 'couple' ? previous.promise : list(items);
  });
  menu.onLoad();
  menu.onShow();
  await settle();
  menu.onSearchInput({ detail:{ value:'蓝莓' } });
  const pending = menu.onCategoryTap(tap({ id:'couple' }));
  menu.onHide();
  book.onAllCakes();
  book.onAllCakes();
  assert.equal(changes.length, 1);
  assert.equal(changes[0].url, '/pages/goods/goods');
  menu.onShow();
  previous.resolve(list([items[1]]));
  await pending;
  await settle();
  assert.deepEqual(calls.map(q => [q.category, q.keyword]), [['',''], ['couple','蓝莓'], ['','']]);
  assert.equal(menu.data.searchText, '');
  assert.equal(menu.data.queryCategory, 'all');
  assert.equal(menu.data.activeCategory, 'all');
  assert.equal(menu.data.filteredGoods.length, items.length);
  await menu.onCategoryTap(tap({ id:'birthday' }));
  menu.onHide();
  menu.onShow();
  await settle();
  assert.equal(menu.data.queryCategory, 'birthday');
  assert.equal(calls.length, 4);
});

test('图鉴首次进入新点单页只加载一次，跳转失败不影响下一次常规访问', async t => {
  const calls = [];
  const { menu, book, changes } = catalogTabs(t, data => {
    calls.push(data);
    return list(items);
  });
  book.onAllCakes();
  menu.onLoad();
  menu.onShow();
  await settle();
  assert.equal(calls.length, 1);
  await menu.onCategoryTap(tap({ id:'couple' }));
  menu.onHide();
  await book.onShow();
  book.onAllCakes();
  changes.at(-1).fail();
  menu.onShow();
  await settle();
  assert.equal(menu.data.queryCategory, 'couple');
  assert.equal(calls.length, 3);
});

test('点单按页分组追加，避免回填导致已显示行重排，重复分类的标题与滚动锚点独立', async t => {
  const first = items[0];
  const last = items[1];
  const later = { ...first, goodsId:'later-birthday' };
  const more = { ...last, goodsId:'later-couple' };
  const end = { ...more, goodsId:'end-couple' };
  const duplicate = { ...first, name:'忽略被重复返回的同一商品' };
  const pages = [
    list([last, first, duplicate], 'next'),
    list([more, later, duplicate, later], 'third'),
    list([end, last, end])
  ];
  const page = mount(t, 'goods', { cloud:{ async callFunction() { return pages.shift(); } } });
  page.onLoad();
  await settle();
  const before = structuredClone(page.data.filteredGoods);
  assert.deepEqual(before.map(row => row.goodsId), [first.goodsId, last.goodsId]);
  await page.onLoadMore();
  assert.deepEqual(page.data.filteredGoods.slice(0, 2), before);
  assert.deepEqual(page.data.filteredGoods.map(row => row.goodsId), [first.goodsId, last.goodsId, later.goodsId, more.goodsId]);
  await page.onLoadMore();
  const rows = page.data.filteredGoods;
  assert.equal(rows.length, 5);
  const groups = rows.filter(row => row.startsGroup);
  assert.deepEqual(groups.map(row => row.category), ['birthday', 'couple', 'birthday', 'couple']);
  assert.equal(new Set(groups.map(row => row.sectionId)).size, 4);
  assert.equal(rows[4].startsGroup, false);
  assert.equal(rows[4].goodsId, end.goodsId);
  for (const group of groups) {
    assert.match(group.sectionId, /^section-[a-z]+-\d+$/);
    page.onGoodsScroll({ detail:{ anchor:group.category } });
    assert.equal(page.data.activeCategory, group.category);
    assert.equal(page.data.queryCategory, 'all');
  }
  assert.equal(page.data.hasMore, false);
});
