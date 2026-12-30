'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { customerPages, compilePage } = require('../preview/build');
const { compile } = require('../preview/compile-wxml');
const { render } = require('../preview/render');
const productImage = require('../miniprogram/utils/product-image.wxs');
const { defaults } = require('../miniprogram/utils/decoration');
const { TIERS } = require('../miniprogram/utils/tiers');

// Minimal DOM for exercising compiled customer pages without browser dependencies.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.ownerDocument = document;
    this.childNodes = [];
    this.attrs = {};
    this.style = {
      setProperty(key, value) { this[key] = value; },
      removeProperty(key) { delete this[key]; }
    };
    this.classList = { contains: name => this.className?.split(' ').includes(name) };
  }
  get children() { return this.childNodes.filter(child => child.tag); }
  get lastChild() { return this.childNodes.at(-1); }
  get text() { return this.nodeValue ?? this.textContent ?? this.childNodes.map(node => node.text).join(''); }
  get all() { return [this, ...this.children.flatMap(el => el.all)]; }
  getAttribute(key) { return this.attrs[key]; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(type, listener) { this[type] = listener; }
  replaceChildren() { this.childNodes = []; }
  remove() {
    if (this.parent) this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1);
    this.parent = null;
  }
  insertBefore(node, next) {
    node.remove();
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, node);
    node.parent = this;
    return node;
  }
  appendChild(child) { return this.insertBefore(child, null); }
}

const document = {
  createElement: tag => new Element(tag),
  createTextNode: () => new Element(null)
};

function mount(name, data = {}, handlers = {}) {
  const template = vm.runInNewContext(compilePage(name));
  const root = new Element('body');
  const wx = { showToast({ title }) { this.title = title; } };
  const page = { data, ...handlers };
  const draw = () => render({ root, template, page, imageUrl: url => url, productImage, wx });
  const find = name => root.all.find(el => el.tag === name || el.className?.split(' ').includes(name));
  draw();
  return { root, find, page, wx, draw };
}

test('all customer templates render, closed tags and the supported component list are checked at build time', () => {
  for (const name of customerPages) assert.ok(mount(name).root.children.length, name);
  assert.throws(() => compile('<view></text>'), /结束标签/);
  assert.throws(() => compile('<unknown/>'), /尚未支持/);
});

test('首页按已选顺序展示品牌资讯和到店入口，海报跳转不触发额外翻页', () => {
  const links = [];
  const data = {
    logo: '/image/brand/logo.png', theme: '#386354', announcement: '夏日上新',
    posters: [{ id: 'a', src: '/image/brand/poster-2.jpg', title: '海报', link: 'goods' }],
    sections: [{ id: 'stories' }, { id: 'fulfillment' }],
    stories: { ...defaults().slots.stories, title: '品牌新刊', cta: '阅读', link: 'stories' }
  };
  const { root, find, draw } = mount('index', data, {
    onPosterTap(event) { links.push(event.currentTarget.dataset.link); },
    onDecorationTap(event) { links.push(event.currentTarget.dataset.link); }
  });
  assert.equal(find('home').style['--shop-accent'], data.theme);
  assert.equal(find('brand').attrs.src, data.logo);
  assert.equal(find('hero-photo').attrs.src, data.posters[0].src);
  assert.equal(find('store-announcement').text, '夏日上新');
  assert.equal(find('caption').text, data.stories.caption);
  assert.equal(find('story-cta').text, '阅读');
  assert.equal(find('mini').attrs.src, data.stories.src);
  assert.ok(root.text.indexOf('品牌新刊') < root.text.indexOf('到店自提'));
  assert.equal(find('shortcuts'), undefined);
  find('hero-photo').onclick({ stopPropagation() { links.push('stop'); } });
  find('news').onclick();
  assert.deepEqual(links, ['stop', 'goods', 'stories']);
  data.sections.reverse();
  data.stories.caption = '';
  data.stories.cta = '';
  data.announcement = '';
  data.theme = '#ffffff;background:red';
  draw();
  assert.equal(find('home').style['--shop-accent'], undefined);
  assert.ok(root.text.indexOf('到店自提') < root.text.indexOf('品牌新刊'));
  assert.equal(find('store-announcement'), undefined);
  assert.equal(find('caption'), undefined);
  assert.equal(find('story-cta'), undefined);
  assert.equal(find('page-turn'), undefined);
  find('news').onclick();
  assert.deepEqual(links, ['stop', 'goods', 'stories', 'stories']);
});

test('纯图片资讯不渲染文字和遮罩，完整展示图片并保留商家设置的跳转', () => {
  const data = { sections: [{ id: 'stories' }], stories: { ...defaults().slots.stories, layout: 'image', cta: '阅读', link: 'collection' } };
  const links = [];
  const { find } = mount('index', data, {
    onDecorationTap(event) { links.push(event.currentTarget.dataset.link); }
  });
  assert.equal(find('mini').attrs.mode, 'aspectFit');
  assert.equal(find('story-copy'), undefined);
  assert.equal(find('collection-title'), undefined);
  assert.equal(find('caption'), undefined);
  assert.equal(find('story-cta'), undefined);
  find('news').onclick();
  assert.deepEqual(links, ['collection']);
});

test('首页门店卡只提供添加微信快捷入口', () => {
  const calls = [];
  const data = { ...defaults(), sections:[{id:'store'}], store:null, shopContactOpen:false };
  const { find, draw } = mount('index',data,{
    onStores() { calls.push('store'); },
    onShopContact() { data.shopContactOpen=true; draw(); },
    onCloseShopContact() { data.shopContactOpen=false; draw(); },
    onShopContactMove() {}
  });
  assert.equal(find('store-name').text, '查看门店信息');
  assert.equal(find('store-detail'), undefined);
  find('store-info').onclick();
  data.store = {name:'测试门店', hours:'10:00–18:00', address:'长街三号'};
  draw();
  assert.equal(find('store-name').text, data.store.name);
  assert.equal(find('store-hours').text, '营业时间　10:00–18:00');
  assert.equal(find('store-address').text, data.store.address);
  assert.equal(find('store-art').attrs.src, '/image/brand/home-store.png');
  assert.equal(find('extra-links').children.filter(el => el.tag === 'button').length, 1);
  assert.equal(find('notice-link'), undefined);
  assert.equal(find('cart-button'), undefined);
  assert.equal(find('book-link'), undefined);
  assert.equal(find('wechat-link').text, '添加微信');
  find('wechat-link').onclick();
  draw();
  assert.ok(find('shop-contact-overlay'));
  assert.equal(find('shop-contact-qr'), undefined);
  assert.match(find('shop-contact-empty').text, /微信二维码尚未上传/);
  find('shop-contact-close').onclick();
  assert.equal(find('shop-contact-overlay'), undefined);
  assert.deepEqual(calls, ['store']);
});

test('门店已上传微信二维码时显示可长按扫码添加微信', () => {
  const data = { ...defaults(), shopContactQr: '/image/brand/wechat-contact.png', shopContactOpen: true };
  const { find } = mount('index',data,{ onShopContactMove() {}, onCloseShopContact() {} });
  assert.equal(find('shop-contact-qr').attrs.src, data.shopContactQr);
  assert.match(compilePage('index'), /show-menu-by-longpress/);
  assert.match(find('shop-contact-note').text, /长按二维码添加门店微信/);
});

test('首页隐藏店铺信息后仍能选店，单张海报隐藏分页，两种取货入口分别传值', () => {
  const events = [];
  const data = defaults();
  data.sections = [{ id: 'fulfillment' }, { id: 'contact' }];
  data.posters = data.posters.slice(0, 1);
  data.currentImage = 0;
  const { find } = mount('index', data, {
    onStores() { events.push('stores'); },
    onHeroImageError(e) { events.push(e.currentTarget.dataset.id); },
    goToGoods(e) { events.push(e.currentTarget.dataset.mode); },
    onService() { events.push('service'); }
  });
  assert.equal(find('store-panel'), undefined);
  assert.equal(find('pager'), undefined);
  find('nearby-store').onclick();
  find('hero-photo').onerror();
  find('pickup').onclick();
  find('delivery').onclick();
  find('contact').onclick();
  assert.deepEqual(events, ['stores', data.posters[0].id, 'pickup', 'delivery', 'service']);
});

test('内置海报展示品牌落款，自定义图片完整显示，混播期间保持相同的分页区域', () => {
  const data = { ...defaults(), currentImage: 0, cover: '1' };
  data.posters[1].src = '/image/goods/商品_03.jpg';
  const { find, draw } = mount('index', data);
  assert.ok(find('cover-1'));
  assert.equal(find('signature').text, '传递甜蜜的讯号');
  assert.ok(find('fade'));
  assert.ok(find('paging'));
  assert.equal(find('entry-mark').attrs.src, '/image/brand/sweet-signal.png');
  data.currentImage = 1;
  data.cover = '';
  draw();
  assert.equal(find('signature'), undefined);
  assert.equal(find('fade'), undefined);
  assert.ok(find('paging'));
  assert.equal(find('hero-photo').attrs.mode, 'aspectFit');
  data.posters = [data.posters[1]];
  data.currentImage = 0;
  draw();
  assert.equal(find('poster-foot'), undefined);
  assert.equal(find('hero-photo').attrs.src, data.posters[0].src);
});

test('点单页分类图可使用指定图片或首件商品图片，搜索隐藏推广内容', () => {
  const links = [];
  const { slots, banners } = defaults();
  const data = {
    queryCategory: 'all', collection: slots.collection, rewards: slots.rewards, banners,
    filteredGoods: [{ goodsId: 'a', name: '草莓蛋糕', category: 'couple', groupName: '情侣蛋糕', subtitle: 'Pour deux', startsGroup: true, image: '/image/goods/商品_01.png' }]
  };
  const { find, draw } = mount('goods', data, {
    onDecorationTap(event) { links.push(event.currentTarget.dataset.link); }
  });
  assert.equal(find('series-photo').attrs.src, '/image/goods/商品_01.jpg');
  assert.ok(find('series-auto'));
  assert.equal(find('series-photo').attrs.mode, 'aspectFill');
  assert.equal(find('series-caption').text, 'Pour deux');
  assert.equal(find('series-name').text, '情侣蛋糕 ›');
  assert.equal(find('section-title'), undefined);
  assert.equal(find('series-title'), undefined);
  assert.ok(find('search-input'));
  assert.equal(find('cart-link'), undefined);
  assert.equal(find('offer'), undefined);
  assert.equal(find('open-book').text, '查看图鉴　›');
  assert.equal(find('collection-title').text, slots.collection.title);
  assert.equal(find('rewards-title').text, slots.rewards.title);
  find('collection').onclick();
  find('rewards').onclick();
  data.collection.visible = false;
  Object.assign(banners.couple, { title: '双人精选', link: 'none' });
  draw();
  assert.ok(find('section-title'));
  assert.equal(find('series-name').text, '双人精选');
  Object.assign(banners.couple, { src: '/image/brand/poster-1.jpg', title: '双人精选', link: 'stories' });
  draw();
  assert.equal(find('collection'), undefined);
  assert.ok(find('rewards'));
  assert.equal(find('series-photo').attrs.src, banners.couple.src);
  assert.equal(find('series-photo').attrs.mode, 'aspectFill');
  assert.equal(find('series-auto'), undefined);
  assert.equal(find('series-copy'), undefined);
  assert.equal(find('series-title').text, '双人精选');
  find('series').onclick();
  assert.deepEqual(links, ['collection', 'rewards', 'stories']);
  banners.couple.visible = false;
  draw();
  assert.equal(find('series'), undefined);
  assert.ok(find('section-title'));
  banners.couple.visible = data.collection.visible = true;
  data.searchText = '草莓';
  draw();
  for (const name of ['series', 'collection', 'rewards']) assert.equal(find(name), undefined);
  assert.equal(find('goods-name').text, '草莓蛋糕');
});

test('会员卡仅为实际等级显示个人成长进度，预览其他等级保留门槛和会员码入口', () => {
  const member = { tier: TIERS[1], growth: 45, progressPercent: 50 };
  const data = { member, tiers: TIERS, tier: member.tier, currentImage: 1 };
  const calls = [];
  const { root, find, draw } = mount('my', data, {
    onMenuTap(event) { calls.push(String(event.currentTarget.dataset.id)); },
    onTier(event) {
      data.currentImage = Number(event.currentTarget.dataset.index);
      data.tier = TIERS[data.currentImage];
    }
  });
  const all = name => root.all.filter(el => el.classList.contains(name));
  assert.equal(all('profile-card').length, 5);
  assert.equal(all('progress').length, 1);
  assert.equal(find('progress-fill').style.width, '50%');
  const card = index => all('profile-card')[index];
  assert.match(card(1).text, /45/);
  assert.doesNotMatch(card(1).text, /等级预览/);
  const code = card(1).all.find(el => el.classList.contains('code'));
  code.onclick({ stopPropagation() { calls.push('stop'); } });
  assert.deepEqual(calls, ['stop', '14']);

  all('tier-tab')[2].onclick();
  draw();
  assert.equal(data.currentImage, 2);
  assert.match(card(2).text, /等级预览/);
  assert.ok(card(2).text.includes(String(TIERS[2].threshold)));
  assert.doesNotMatch(card(2).text, /45/);
  assert.equal(all('progress').length, 1);
  assert.ok(card(1).all.includes(find('progress')));

  for (const progressPercent of [0, 100]) {
    data.member = { ...member, progressPercent };
    draw();
    assert.equal(find('progress-fill').style.width, progressPercent + '%');
  }
  data.member = null;
  draw();
  assert.equal(find('progress'), undefined);
  assert.doesNotMatch(find('tier-swiper').text, /45|当前等级/);
});

test('我的订单中心独占一行，位于资产和海报之间，隐藏轮播后仍保留唯一入口', () => {
  const item = { ...defaults().slots.myStories, id: 'myStories', cta: '看详情' };
  const data = { promos: [item], bannerIndex: 0, canUseStaffWorkbench: true };
  const calls = [];
  const { root, find, draw } = mount('my', data, {
    onDecorationTap(event) { assert.equal(event.currentTarget.dataset.link, item.link); },
    onMenuTap(event) { calls.push(String(event.currentTarget.dataset.id)); }
  });
  function checkOrderEntry() {
    const entry = find('order-center');
    assert.equal(entry.tag, 'button');
    assert.equal(entry.attrs['data-id'], '1');
    assert.equal(root.all.filter(el => el.attrs['data-id'] === '1').length, 1);
    assert.equal((root.text.match(/订单中心/g) || []).length, 1);
    assert.match(entry.text, /订单中心/);
    assert.doesNotMatch(root.text, /购物车/);
    const rows = find('summary').parent.children;
    const position = rows.indexOf(entry);
    assert.ok(position > rows.indexOf(find('summary')));
    assert.ok(position < rows.indexOf(find('services-heading')));
    if (data.promos.length) assert.ok(position < rows.indexOf(find('promotions')));
    entry.onclick();
  }
  checkOrderEntry();
  assert.equal(find('banner-photo').attrs.src, item.src);
  assert.equal(find('banner-cta').text, '看详情');
  find('banner').onclick();
  data.promos = [];
  draw();
  assert.equal(find('promotions'), undefined);
  assert.ok(find('staff-entry'));
  checkOrderEntry();
  assert.deepEqual(calls, ['1', '1']);
});

test('个人信息入口仅保留在服务菜单，客服区按门店配置独立显示电话和营业时间', () => {
  const calls = [];
  const data = { menuItems: [
    { id: 13, name: '兑换记录', icon: 'brand/category-orders' },
    { id: 4, name: '个人信息', icon: 'controls/profile' }
  ], customerServicePhone: '', businessHours: '', shopContactOpen: false };
  const { root, find, wx, draw } = mount('my', data, {
    onMenuTap(event) { calls.push(String(event.currentTarget.dataset.id)); },
    onPhoneTap() { calls.push('phone'); },
    onShopContact() { calls.push('wechat'); data.shopContactOpen = true; draw(); },
    onCloseShopContact() { data.shopContactOpen = false; draw(); },
    onShopContactMove() {}
  });
  assert.equal(find('cover').attrs.bindtap, undefined);
  assert.equal(find('edit'), undefined);
  assert.match(find('services-heading').text, /我的服务/);
  assert.equal(find('records-link'), undefined);
  assert.ok(find('menu-list').text.includes('兑换记录'));
  assert.ok(find('menu-list').text.includes('个人信息'));
  assert.equal(find('call'), undefined);
  assert.equal(find('hours'), undefined);
  assert.ok(find('support').all.includes(find('contact')));
  assert.equal(find('contact').tag, 'button');
  assert.match(find('contact').text, /添加微信/);
  find('contact').onclick();
  assert.deepEqual(calls, ['wechat']);
  assert.equal(find('shop-contact-overlay') != null, false);
  assert.ok(find('support').all.includes(find('licenses')));
  assert.match(find('licenses').text, /经营证照公示/);
  find('licenses').onclick();
  data.customerServicePhone = '00001234567';
  draw();
  assert.ok(find('support').all.includes(find('call')));
  assert.match(find('call').text, /电话客服/);
  assert.ok(!root.text.includes(data.customerServicePhone));
  assert.equal(find('hours'), undefined);
  find('call').onclick();
  data.customerServicePhone = '';
  data.businessHours = '09:00-21:00';
  draw();
  assert.equal(find('call'), undefined);
  assert.ok(find('support').all.includes(find('hours')));
  assert.ok(find('hours').text.includes(data.businessHours));
  assert.deepEqual(calls, ['wechat', '8', 'phone']);
});

test('goods page preserves scroll and composition, renders nested options, and stops catchtap', () => {
  const calls = [];
  const data = {
    loading: true, loadError: '失败', searchText: '', filteredGoods: [
      { id: 2, goodsId: 'g2', name: '<img onerror=x>', image: '/image/goods/商品_01.png', specConfig: {} }
    ],
    specSections: [{ key: 'size', label: '尺寸' }], selectedSpec: { size: '大' },
    specOptions: { size: [{ name: '大', price: 10, sizePriceText: '108.50' }] }
  };
  const { find, draw, root } = mount('goods', data, {
    onSearchInput(event) { calls.push(event.detail.value); },
    onCartIconTap(event) { calls.push(event.currentTarget.dataset.id); },
    onSpecOptionTap(event) { calls.push(event.currentTarget.dataset); },
    onGoodsScroll(event) { assert.equal(event.detail.scrollTop,201); assert.equal(event.detail.anchor,'all'); },
    onLoadMore() { calls.push('load'); }
  });
  assert.equal(find('empty-state').text, '商品加载中…');
  const input = find('input');
  const scroll = find('goods-scroll');
  input.compositionstart();
  input.value = '蛋';
  input.oninput({ isComposing: true });
  const items = data.filteredGoods;
  data.loading = false;
  data.filteredGoods = [];
  draw();
  assert.equal(find('empty-state').text, '失败');
  assert.equal(find('input'), input);
  assert.equal(input.value, '蛋');
  input.compositionend();
  input.oninput({});
  assert.deepEqual(calls, ['蛋']);
  data.filteredGoods = items;
  data.searchText = '蛋';
  draw();
  assert.equal(find('goods-name').text, '<img onerror=x>');
  assert.equal(find('end-state').text, '失败');
  data.loadError = '';
  draw();
  assert.equal(find('goods-name').text, '<img onerror=x>');
  assert.equal(root.all.filter(el => el.tag === 'img').length, 2);
  assert.equal(find('store-mark').attrs.src, '/image/brand/mark.png');
  assert.equal(find('goods-img').attrs.src, '/image/goods/商品_01.jpg');
  find('spec-btn').onclick({ stopPropagation() { calls.push('stop'); } });
  Object.assign(scroll, { scrollTop: 201, scrollHeight: 700, clientHeight: 400 });
  scroll.onscroll();
  data.showSpecPopup = true;
  draw();
  assert.equal(find('goods-scroll'), scroll);
  assert.equal(scroll.scrollTop, 201);
  assert.equal(find('spec-option').text, '大¥108.50');
  assert.match(find('spec-option').className, /active/);
  find('spec-option').onclick();
  assert.deepEqual(calls, ['蛋', 'stop', 2, 'load', { spec: 'size', name: '大' }]);
});

test('checkout offers actual slot labels and the address default switch reports a boolean', () => {
  const data = { slots: [{ label: '今天上午' }, { label: '今天下午' }], slotIndex: -1 };
  const { find, draw } = mount('checkout', data, {
    onSlotChange(event) { this.data.slotIndex = event.detail.value; }
  });
  const select = find('select');
  assert.deepEqual(select.children.map(el => el.text), ['请选择预约时段', '今天上午', '今天下午']);
  select.value = '1';
  select.onchange();
  draw();
  assert.equal(data.slotIndex, 1);
  assert.equal(find('select').value, '1');
  assert.equal(find('select').children.length, 2);
  const address = mount('address-edit', {}, {
    onDefaultChange(event) { this.data.isDefault = event.detail.value; }
  });
  const toggle = address.find('input');
  toggle.checked = true;
  toggle.onchange();
  assert.equal(address.page.data.isDefault, true);
});

test('购物车合并同味夹心、区分上下层，收起推荐不影响勾选与结算', () => {
  const item = { _id: 'row', name: '莓果', sizeText: '6寸', fillingText: '草莓', lowerText: '草莓', checked: true };
  const data = {
    cartItems: [item], selectedCount: 1, orderMode: 'delivery',
    recommendItems: [
      { goodsId: 'a', name: '芋泥', specConfig: {}, unitPrice: '218', variablePrice: true },
      { goodsId: 'b', name: '抹茶', specConfig: {}, unitPrice: '190', variablePrice: false }
    ]
  };
  const clicks = [];
  const { find, draw, root } = mount('cart', data, {
    toggleRecommendations() { data.recommendCollapsed = !data.recommendCollapsed; },
    onRecommendItemTap(e) { clicks.push(e.currentTarget.dataset.goodsId); },
    onItemTap(e) { clicks.push(e.currentTarget.dataset.id); },
    onBrowseGoods() { clicks.push('goods'); }
  });
  assert.equal(find('delivery-notice'), undefined);
  assert.match(find('cart-top-actions').text, /＋继续点单›/);
  assert.equal(find('delivery-hint'), undefined);
  find('browse-link').onclick();
  assert.equal(find('layer-line').text, '双层夹心草莓');
  find('edit-spec').onclick();
  const cards = root.all.filter(el => el.classList.contains('recommend-card'));
  assert.match(cards[0].text, /¥218起/);
  assert.doesNotMatch(cards[1].text, /起/);
  cards[1].onclick();
  assert.deepEqual(clicks, ['goods', 'row', 'b']);
  find('recommend-header').onclick();
  item.lowerText = '香草';
  draw();
  assert.match(find('edit-spec').text, /上层草莓\s*下层香草/);
  assert.match(find('recommend-header').text, /展开/);
  assert.equal(find('recommend-card'), undefined);
  assert.equal(find('custom-checkbox').classList.contains('checked'), true);
  assert.equal(find('settlement-btn').disabled, false);
  find('recommend-header').onclick();
  draw();
  assert.ok(find('recommend-card'));
});

test('空车保留点单入口，推荐为空时不留占位，推荐失败可以单独重试', () => {
  const data = { cartItems: [], recommendItems: [] };
  let retries = 0;
  const { find, draw } = mount('cart', data, { retryRecommend() { retries++; } });
  assert.equal(find('browse-btn').text, '去点单');
  assert.equal(find('recommend-section'), undefined);
  assert.equal(find('settlement-bar'), undefined);
  data.recommendError = '点击重试';
  draw();
  find('recommend-state').onclick();
  assert.equal(retries, 1);
  data.cartError = '购物车加载失败';
  draw();
  assert.equal(find('recommend-section'), undefined);
  assert.equal(find('cart-state').text, data.cartError);
});

test('object datasets, camelCase, add-WeChat button and legacy order fallbacks', () => {
  const item = { _id: 'reward', title: '蛋糕' };
  const scores = mount('scores', { store: [item], visibleItems: [item] }, {
    redeem(event) { assert.equal(event.currentTarget.dataset.item, item); }
  });
  scores.find('coupon-card').onclick();
  const my = mount('my', { menuItems: [{ id: 6 }], shopContactOpen:false },
    { onShopContact() { this.called = true; }, onCloseShopContact() {} });
  my.find('contact').onclick();
  assert.equal(my.page.called, true);
  const order = mount('order-detail', { order: {} });
  assert.match(order.root.text, /历史订单未记录时段/);
});

test('licenses respect their conditional list and avatar selection remains local', () => {
  const data = {
    state: 'empty',
    licenses: [{ licenseId: '1', imageFileId: 'a' }, { licenseId: '2', imageFileId: 'b' }]
  };
  const licenses = mount('business-licenses', data, {
    onPreview(event) { this.data.current = event.currentTarget.dataset.url; }
  });
  assert.equal(licenses.find('img'), undefined);
  data.state = 'ready';
  licenses.draw();
  const images = licenses.root.all.filter(el => el.tag === 'img');
  assert.equal(images.length, 2);
  images[1].onclick();
  assert.equal(data.current, 'b');

  const profile = mount('profile', { submitting: true });
  assert.equal(profile.find('avatar-button').disabled, true);
  profile.page.data.submitting = false;
  profile.draw();
  profile.find('avatar-button').onclick();
  assert.match(profile.wx.title, /选择头像/);
});

test('carousel emits the new image index and redraws the active slide', () => {
  const data = { product: {}, images: ['a', 'b'], currentImage: 0 };
  const { find, draw } = mount('goods-detail', data, {
    onSwiperChange(event) { this.data.currentImage = event.detail.current; }
  });
  find('swiper').lastChild.onclick({ stopPropagation() {} });
  draw();
  assert.equal(find('indicator').text, '2 / 2');
  assert.equal(find('swiper').children[0].hidden, true);
  assert.equal(find('swiper').children[1].hidden, false);
});

test('配送不可用时明确提示确认自提，运费重算中也不能点提交', () => {
  const data = {
    config: { capabilities: { deliveryAvailable: false } }, slots: [], slotIndex: -1,
    fulfillmentType: 'STORE_PICKUP', pickupConfirmationRequired: true
  };
  const { find, draw } = mount('checkout', data);
  assert.match(find('delivery-warning').text, /确认到店自提/);
  assert.equal(find('submit').disabled, true);
  data.pickupConfirmationRequired = false;
  draw();
  assert.equal(find('submit').disabled, false);
  data.quoting = true;
  draw();
  assert.equal(find('submit').disabled, true);
});

test('点单、购物车、商品详情均呈现同一组规格选项、加价与事件', () => {
  for (const name of ['goods', 'cart', 'goods-detail']) {
    let selection;
    const { find } = mount(name, {
      product: { name: '蛋糕' }, images: [], canPurchase: true, quantity: 1,
      showSpecPopup: true, currentItem: {}, currentEditItem: {},
      specSections: [{ key: 'cream', label: '奶油加量' }],
      specOptions: { cream: [{ name: '加奶油', price: 8 }] }, selectedSpec: { cream: '加奶油' }
    }, { onSpecOptionTap(event) { selection = event.currentTarget.dataset; } });
    const option = find('spec-option');
    assert.match(option.className, /active/);
    assert.equal(option.text, '加奶油+¥8');
    option.onclick();
    assert.deepEqual(selection, { spec: 'cream', name: '加奶油' });
  }
});

test('会员码直接展示会员卡，品牌图标只在有效二维码中心出现', () => {
  const data = { member: { tier: TIERS[0] }, qrLogo: '/image/brand/mark.png', coupons: [] };
  const { find, draw } = mount('member-code', data);
  assert.equal(find('pass-top'), undefined);
  assert.equal(find('qr-badge'), undefined);
  Object.assign(data, { qr: 'sample', token: '001234567890' });
  draw();
  assert.equal(find('qr-logo').attrs.src, data.qrLogo);
  assert.ok(find('qr-frame').all.includes(find('qr-logo')));
  data.qrLogo = '';
  draw();
  assert.equal(find('qr-badge'), undefined);
  assert.equal(find('pass-qr').attrs.src, data.qr);
  data.inactive = true;
  draw();
  assert.equal(find('qr-frame'), undefined);
});

test('我的券只为可使用的券提供查看码按钮，列表不直接显示券码', () => {
  const entry = { title: '蛋糕券', usable: true, statusText: '可使用', benefitCode: 'DEMO-42' };
  const data = { activeTab: 'benefits', benefits: [entry] };
  const { root, find, draw } = mount('scores', data, {
    onShowBenefit(event) {
      assert.equal(event.currentTarget.dataset.code, entry.benefitCode);
      data.benefitPass = { title: entry.title, codeText: entry.benefitCode, qr: 'sample' };
    },
    closeBenefit() { data.benefitPass = null; }
  });
  assert.doesNotMatch(root.text, /DEMO-42/);
  find('exchange-btn').onclick();
  draw();
  assert.equal(find('ticket-title').text, entry.title);
  assert.equal(find('ticket-qr').attrs.src, 'sample');
  assert.equal(find('ticket-number').text, entry.benefitCode);
  find('ticket-close').onclick();
  entry.usable = false;
  entry.statusText = '已使用';
  draw();
  assert.equal(find('benefit-ticket'), undefined);
  assert.equal(find('exchange-btn'), undefined);
  assert.match(root.text, /已使用/);
});

test('图鉴同步时避免闪现原图，待点亮款只模糊照片，收集后展示清晰原图和印章', () => {
  const card = { goodsId:'cake', image:'/image/brand/point-cover.jpg', name:'芭乐布蕾', lit:false };
  const data = { cards:[card], progress:null, progressStatus:'loading', sortOptions:['综合排序'], sortIndex:0 };
  const { find, draw } = mount('collection', data);
  assert.equal(find('concealed'), find('photo'));
  assert.equal(find('state-tag'), undefined);
  data.progressStatus = 'ready';
  data.progress = { count:0, rewards:[], percent:0, scores:0 };
  draw();
  assert.ok(find('unlit'));
  assert.equal(find('photo-frame').children[0], find('concealed'));
  assert.equal(find('state-tag').text, '待点亮');
  card.lit = true;
  draw();
  assert.equal(find('concealed'), undefined);
  assert.equal(find('photo').attrs.src, card.image);
  assert.ok(find('seal-paper'));
  data.progress = null;
  data.progressStatus = 'error';
  draw();
  assert.equal(find('concealed'), undefined);
  assert.equal(find('seal-paper'), undefined);
});

test('图鉴卡面只在进度可用时标记款式，区分已领、可领与未达标并正确传递档位', () => {
  const { readProgress } = require('../miniprogram/pages/collection/progress');
  const { summary } = readProgress({
    goodsIds:['a','b','c','d','e'], scores:90,
    milestones:[{threshold:3,points:100,claimed:true}, {threshold:5,points:200,claimed:false},
      {threshold:8,points:500,claimed:false}]
  });
  const events = [];
  const data = {
    cards:[{goodsId:'a',name:'蓝莓多多',lit:true}, {goodsId:'f',name:'芭乐布蕾',lit:false}],
    progress:null, progressStatus:'error', filter:'all', sortOptions:['综合排序'], sortIndex:0, claiming:0
  };
  const { root, find, draw } = mount('collection', data, {
    onClaim(e) { events.push(e.currentTarget.dataset.threshold); },
    onFilter(e) { events.push(e.currentTarget.dataset.filter); }
  });
  assert.ok(find('progress-retry'));
  assert.equal(find('state-tag'), undefined);
  assert.equal(find('seal-paper'), undefined);
  assert.equal(find('unlit'), undefined);
  assert.equal(find('lit'), undefined);
  assert.doesNotMatch(find('cake').getAttribute('aria-label'), /点亮/);
  data.progress = summary;
  draw();
  const all = name => root.all.filter(el => el.classList.contains(name));
  assert.match(find('lit').getAttribute('aria-label'), /蓝莓多多，已点亮/);
  assert.match(find('unlit').getAttribute('aria-label'), /芭乐布蕾，待点亮/);
  assert.deepEqual(all('state-tag').map(tag => tag.text), ['已点亮','待点亮']);
  assert.deepEqual(all('seal-paper').map(img => img.attrs.src), ['/image/brand/book-seal.png']);
  assert.ok(find('lit').all.includes(find('seal-paper')));
  assert.deepEqual(all('state-heart').map(heart => heart.attrs.src),
    ['/image/brand/heart-lit.png','/image/brand/heart-outline.png']);
  assert.deepEqual(all('reward').map(btn => btn.disabled), [true,false,true]);
  assert.deepEqual(all('reward-action').map(el => el.text), ['已领取','领取奖励','还差 3 款']);
  find('available').onclick();
  all('filter')[2].onclick();
  assert.deepEqual(events, [5,'unlit']);
  data.claiming = 5;
  draw();
  assert.ok(all('reward').every(btn => btn.disabled));
  assert.match(find('available').text, /领取中/);
});

test('商品卡的规格和加购按钮互斥，自提时间在配送模式下切换为提前量', () => {
  const { menuCard } = require('../miniprogram/pages/goods/menu-card');
  const cake = require('../preview/demo-goods')[0];
  const fixed = Object.fromEntries(Object.entries(cake.specConfig).map(([key, rows]) => [key, rows.slice(0,1)]));
  const data = { filteredGoods:[menuCard({ ...cake, goodsId:'cake-0' })], orderMode:'pickup',
    minAdvanceHours:24, pickupHint:'最快明天 10:00 自提' };
  const calls = [];
  const { find, draw } = mount('goods', data, { onQuickAdd:e => calls.push(e.currentTarget.dataset.id) });
  assert.ok(find('spec-btn'));
  assert.equal(find('quick-add'), undefined);
  assert.equal(find('goods-price').text, '¥298');
  assert.equal(find('price-unit').text, '起');
  assert.equal(find('goods-english').text, 'Guava Brûlée');
  assert.equal(find('goods-heading').text, '芭乐布蕾Guava Brûlée');
  assert.equal(find('goods-desc').text, '红心芭乐 · 焦糖布蕾');
  assert.equal(find('preorder').text, data.pickupHint);
  data.orderMode = 'delivery';
  data.filteredGoods = [menuCard({ ...cake, goodsId:'cake-1', specConfig:fixed, desc:'芭乐 · 布蕾' })];
  draw();
  assert.equal(find('goods-heading').text, '芭乐布蕾');
  assert.equal(find('goods-english'), undefined);
  assert.equal(find('goods-desc').text, '芭乐 · 布蕾');
  assert.equal(find('spec-btn'), undefined);
  assert.equal(find('price-unit'), undefined);
  assert.equal(find('preorder').text, '需提前 24 小时预订');
  find('quick-add').onclick({stopPropagation() {}});
  assert.deepEqual(calls, ['cake-1']);
  data.minAdvanceHours = 0;
  draw();
  assert.equal(find('preorder'), undefined);
});
