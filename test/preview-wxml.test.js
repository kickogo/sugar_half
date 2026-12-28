'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { customerPages } = require('../preview/build');
const { compile } = require('../preview/compile-wxml');
const { render } = require('../preview/render');
const productImage = require('../miniprogram/utils/product-image.wxs');

// Minimal DOM for exercising compiled customer pages without browser dependencies.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.ownerDocument = document;
    this.childNodes = [];
    this.attrs = {};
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
  const file = path.resolve(__dirname, '../miniprogram/pages', name, name + '.wxml');
  const template = vm.runInNewContext(compile(fs.readFileSync(file, 'utf8')));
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

test('goods page preserves scroll and composition, renders nested options, and stops catchtap', () => {
  const calls = [];
  const data = {
    loading: true, loadError: '失败', searchText: '', filteredGoods: [
      { id: 2, goodsId: 'g2', name: '<img onerror=x>', image: '/image/goods/商品_01.png', specConfig: {} }
    ],
    specSections: [{ key: 'size', label: '尺寸' }], selectedSpec: { size: '大' },
    specOptions: { size: [{ name: '大', price: 10 }] }
  };
  const { find, draw, root } = mount('goods', data, {
    onSearchInput(event) { calls.push(event.detail.value); },
    onCartIconTap(event) { calls.push(event.currentTarget.dataset.id); },
    onSpecOptionTap(event) { calls.push(event.currentTarget.dataset); },
    onLoadMore() { calls.push('load'); }
  });
  assert.equal(find('empty-state').text, '商品加载中…');
  const input = find('input');
  const scroll = find('goods-scroll');
  input.compositionstart();
  input.value = '蛋';
  input.oninput({ isComposing: true });
  data.loading = false;
  draw();
  assert.equal(find('empty-state').text, '失败');
  assert.equal(find('input'), input);
  assert.equal(input.value, '蛋');
  input.compositionend();
  input.oninput({});
  assert.deepEqual(calls, ['蛋']);
  data.loadError = '';
  data.searchText = '蛋';
  draw();
  assert.equal(find('goods-name').text, '<img onerror=x>');
  assert.equal(root.all.filter(el => el.tag === 'img').length, 1);
  assert.equal(find('img').attrs.src, '/image/goods/商品_01.jpg');
  find('spec-btn').onclick({ stopPropagation() { calls.push('stop'); } });
  Object.assign(scroll, { scrollTop: 201, scrollHeight: 700, clientHeight: 400 });
  scroll.onscroll();
  data.showSpecPopup = true;
  draw();
  assert.equal(find('goods-scroll'), scroll);
  assert.equal(scroll.scrollTop, 201);
  assert.equal(find('spec-option').text, '大+¥10');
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

test('object datasets, camelCase, WeChat-only buttons and legacy order fallbacks', () => {
  const item = { _id: 'reward', title: '蛋糕' };
  const scores = mount('scores', { store: [item] }, {
    redeem(event) { assert.equal(event.currentTarget.dataset.item, item); }
  });
  scores.find('coupon-card').onclick();
  const cart = mount('cart', { recommendItems: [{ goodsId: 'cake' }] }, {
    onRecommendItemTap(event) { assert.equal(event.currentTarget.dataset.goodsId, 'cake'); }
  });
  cart.find('recommend-card').onclick();
  const my = mount('my', { menuItems: [{ id: 6 }] });
  my.find('button').onclick();
  assert.match(my.wx.title, /微信小程序/);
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
  find('swiper').lastChild.onclick();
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
