'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const club = require('../miniprogram/services/club');
const { codeImage } = require('../miniprogram/utils/club-qr');

test('会员码页保留参考布局和真实会员权益入口', () => {
  const pageRoot = path.join(__dirname, '..', 'miniprogram', 'pages', 'member-code');
  const wxml = fs.readFileSync(path.join(pageRoot, 'member-code.wxml'), 'utf8');
  const wxss = fs.readFileSync(path.join(pageRoot, 'member-code.wxss'), 'utf8');
  const config = JSON.parse(fs.readFileSync(path.join(pageRoot, 'member-code.json'), 'utf8'));

  for (const text of [
    '查看个人资料', '到店出示会员码', 'aria-label="到店会员二维码"',
    '{{tokenText}}', '{{seconds}} 秒后自动更新', 'bindtap="onRefreshCode"',
    '仅供门店确认会员身份，请勿截图或转发', '可用优惠券', '我的券 ›'
  ]) assert.ok(wxml.includes(text), '会员码页缺少参考功能：' + text);
  assert.ok(wxml.includes('src="{{qrLogo}}"'));
  assert.equal(wxml.includes('pass-top'), false);
  assert.equal(wxml.match(/open-type="contact"/g), null);
  assert.equal(config.navigationBarBackgroundColor, '#FFFAF3');
  assert.equal(config.navigationBarTextStyle, 'black');
  assert.match(wxss, /\.member-code\s*\{[^}]*background:\s*var\(--shop-bg\)/s);
  assert.match(wxss, /\.qr-badge\s*\{[^}]*width:\s*15\.15%;\s*height:\s*15\.15%/s);
  assert.match(wxss, /\.member-code\s*\{[^}]*display:\s*flex/s);
  assert.match(wxss, /\.coupon-panel\s*\{\s*margin-top:\s*20rpx/);
});

test('会员码分组保留前导零，扫码仍用原码，刷新和隐藏时同步清除三个显示字段', async t => {
  const script = require.resolve('../miniprogram/pages/member-code/member-code');
  const previous = global.Page;
  let page;
  global.Page = definition => { page = definition; };
  t.after(() => {
    page?.onHide();
    delete require.cache[script];
    global.Page = previous;
  });
  require(script);
  page.setData = updates => Object.assign(page.data, updates);
  page._active = true;
  page.data.member = { level: 1 };
  const requests = [];
  t.mock.method(club, 'code', () => new Promise(resolve => requests.push(resolve)));
  const assertClear = () => {
    for (const field of ['token', 'tokenText', 'qr']) assert.equal(page.data[field], '');
  };
  const first = page.onRefreshCode();
  const token = '001234567890';
  requests.shift()({ token, expiresAt: Date.now() + 30000 });
  await first;
  assert.equal(page.data.tokenText, '0012 3456 7890');
  assert.equal(page.data.token, token);
  assert.equal(page.data.qr, codeImage(token));
  const second = page.onRefreshCode();
  assertClear();
  requests.shift()({ token: '004444444444', expiresAt: Date.now() + 30000 });
  await second;
  assert.equal(page.data.tokenText, '0044 4444 4444');
  page.onHide();
  assertClear();
});
