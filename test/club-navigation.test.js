'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const test = require('node:test');
const { pages, tabBar } = require('../miniprogram/app.json');
const { customerPages } = require('../preview/build');

const root = path.resolve(__dirname, '../miniprogram');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const tabs = tabBar.list.map(item => item.pagePath);
const exists = file => assert.ok(fs.existsSync(path.join(root, file)), file);

test('五个底栏按顺序注册，点单、积分、订单及购物车按页面类型跳转', () => {
  assert.deepEqual(tabBar.list.map(item => item.text), ['首页', '点单', '会员码', '购物车', '我的']);
  assert.deepEqual(tabs, ['index', 'goods', 'member-code', 'cart', 'my'].map(name => 'pages/' + name + '/' + name));
  assert.equal(pages[0], tabs[0]);
  assert.equal(new Set(pages).size, pages.length);
  for (const route of tabs) assert.ok(pages.includes(route), route);
  for (const page of pages) {
    for (const ext of ['.js', '.json', '.wxml', '.wxss']) exists(page + ext);
    const calls = /wx\.(navigateTo|redirectTo|switchTab)\(\{\s*url:\s*['"`]\/(pages\/[\w-]+\/[\w-]+)(\??)/g;
    for (const [, method, target, query] of read(page + '.js').matchAll(calls)) {
      assert.ok(pages.includes(target), page + ' → ' + target);
      assert.equal(method === 'switchTab', tabs.includes(target), page + ' → ' + target);
      if (method === 'switchTab') assert.equal(query, '', target);
    }
  }
});

test('顾客页的静态事件均有对应方法，页面和菜单图片可从本地加载', () => {
  for (const name of customerPages) {
    const page = 'pages/' + name + '/' + name;
    const source = read(page + '.js');
    const template = read(page + '.wxml').replace(/<include\s+src="\.\.\/\.\.\/(templates\/[\w-]+\.wxml)"\s*\/>/g,
      (_, file) => read(file));
    const filename = path.join(root, page + '.js');
    let definition;
    vm.runInNewContext(source, { require: createRequire(filename), Page(value) { definition = value; } }, { filename });
    for (const [, action] of template.matchAll(/\b(?:bind|catch):?\w+="(\w+)"/g)) {
      assert.equal(typeof definition[action], 'function', page + ' → ' + action);
    }
    for (const [file] of (template + source).matchAll(/\/image\/[\w-]+\/[^'"\s{}]+\.(?:png|jpg)/g)) exists(file);
    if (name === 'goods') {
      for (const { id } of definition.data.categories) exists('image/brand/category-' + id + '.png');
    }
    if (name === 'my') {
      for (const { icon } of definition.data.menuItems) exists('image/' + icon + '.png');
    }
  }
});
