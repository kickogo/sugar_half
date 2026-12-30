'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { display } = require('../miniprogram/utils/product-image.wxs');
const root = path.resolve(__dirname, '../miniprogram');

test('published product photos accept both current seeds and legacy local paths', () => {
  const { goods } = require('../config/goods_data.json');
  assert.equal(goods.length, 8);
  for (const { imageUrl } of goods) {
    const legacy = imageUrl.replace('.jpg', '.png');
    assert.equal(display(legacy), imageUrl);
    assert.equal(display(imageUrl), imageUrl);
    assert.ok(fs.existsSync(path.join(root, imageUrl)), imageUrl);
  }
  for (const value of ['', null, undefined, '/image/goods/商品_09.png',
    'cloud://env/image/goods/商品_01.png', 'https://example.test/商品_02.png']) {
    assert.equal(display(value), value);
  }
});

test('tabs, banners and vouchers resolve to packaged files', () => {
  const { tabBar } = require('../miniprogram/app.json');
  const paths = tabBar.list.flatMap(tab => [tab.iconPath, tab.selectedIconPath]);
  for (const page of ['index', 'my', 'scores']) {
    const source = fs.readFileSync(path.join(root, 'pages', page, page + '.js'), 'utf8');
    paths.push(...(source.match(/\/image\/[^'"]+\.(?:jpg|png)/g) || []));
  }
  assert.ok(paths.length >= 18);
  for (const file of paths) assert.ok(fs.existsSync(path.join(root, file)), file);
});

test('我的五档会员卡均有对应的本地图案和配色', () => {
  const { TIERS } = require('../miniprogram/utils/tiers');
  const style = fs.readFileSync(path.join(root, 'pages/my/my.wxss'), 'utf8');
  for (const { level } of TIERS) {
    const art = fs.readFileSync(path.join(root, 'image/brand/tier-' + level + '.png'));
    assert.equal(art.toString('ascii', 1, 4), 'PNG');
    assert.ok(style.includes('.tier-' + level + ' {'));
  }
});
