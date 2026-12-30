'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('customer content routes are registered and public pages expose four remote states', () => {
  const app = JSON.parse(read('miniprogram/app.json'));
  for (const route of ['pages/order-notice/order-notice', 'pages/business-licenses/business-licenses', 'pages/public-content-admin/public-content-admin']) {
    assert.ok(app.pages.includes(route));
  }
  for (const page of ['order-notice', 'business-licenses']) {
    const script = read(`miniprogram/pages/${page}/${page}.js`);
    assert.match(script, /'loading'/); assert.match(script, /'ready'/); assert.match(script, /'empty'/); assert.match(script, /'error'/);
    const markup = read(`miniprogram/pages/${page}/${page}.wxml`);
    assert.doesNotMatch(markup, /<rich-text/);
    assert.match(markup, /publishedAtText/);
  }
});

test('customer service uses native contact and unfulfilled membership claims are absent', () => {
  const myMarkup = read('miniprogram/pages/my/my.wxml');
  const indexMarkup = read('miniprogram/pages/index/index.wxml');
  assert.doesNotMatch(myMarkup, /open-type="contact"/);
  assert.match(myMarkup, /onShopContact/);
  assert.match(myMarkup, /customerServicePhone/);
  assert.doesNotMatch(read('miniprogram/pages/index/index.wxml'), /open-type="contact"/);
  for (const page of ['gifts', 'member-center', 'scores', 'stores', 'stories']) {
    const markup = read(`miniprogram/pages/${page}/${page}.wxml`);
    assert.doesNotMatch(markup, /open-type="contact"/, page);
    assert.match(markup, /onShopContact/, page);
  }
  for (const claim of ['生日专属', '优先配送', '积分双倍', '会员专享', '立即领卡']) {
    assert.equal(myMarkup.includes(claim) || indexMarkup.includes(claim), false, claim);
  }
});

test('local renderer passes a mock-only one-time getPhoneNumber code and never a real phone', () => {
  const renderer = read('preview/render.js');
  assert.match(renderer, /bindgetphonenumber/);
  assert.match(renderer, /preview-phone-authorization/);
  assert.doesNotMatch(renderer, /13800138000|0512-12345678/);
});

test('administrator maintenance entry is capability-gated', () => {
  const markup = read('miniprogram/pages/staff-workbench/staff-workbench.wxml');
  const script = read('miniprogram/pages/staff-workbench/staff-workbench.js');
  assert.match(markup, /wx:if="{{authorized}}"/);
  assert.match(markup, /data-key="{{item\.key}}"/);
  assert.match(script, /content: '\/pages\/public-content-admin\/public-content-admin'/);
  assert.match(script, /capability\.canUseStaffWorkbench !== true/);
});
