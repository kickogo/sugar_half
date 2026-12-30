'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const file = require.resolve('../miniprogram/pages/cart/cart.js');

test('购物车不重复展示取货方式，保留继续点单、双层规格、横滑推荐和独立结算栏', () => {
  const pageRoot = path.resolve(__dirname, '../miniprogram/pages/cart');
  const wxml = fs.readFileSync(path.join(pageRoot, 'cart.wxml'), 'utf8');
  const wxss = fs.readFileSync(path.join(pageRoot, 'cart.wxss'), 'utf8');

  for (const text of ['继续点单', '上层', '下层', '双层夹心', '修改 ›', '全选', '合计']) {
    assert.ok(wxml.includes(text), '购物车缺少信息：' + text);
  }
  assert.doesNotMatch(wxml, /到店自提|同城配送|delivery-mode/);
  assert.match(wxml, /class="cart-top-actions"[\s\S]*?继续点单/);
  assert.match(wxml, /class="browse-plus"[^>]*>＋</);
  assert.match(wxss, /\.browse-link\s*\{[^}]*min-height:\s*max\(44px,76rpx\)[^}]*border-radius:\s*999rpx/s);
  assert.match(wxss, /\.browse-link\s*\{[^}]*white-space:\s*nowrap/s);
  assert.doesNotMatch(wxml, /购物清单|cart-heading|recommend-grid/);
  assert.match(wxml, /<scroll-view[^>]*class="recommend-scroll"[^>]*scroll-x="true"/);
  assert.match(wxss, /\.recommend-scroll\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(wxss, /\.recommend-track\s*\{[^}]*display:\s*flex/);
  assert.doesNotMatch(wxss, /\.recommend-track\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(wxss, /\.settlement-bar\s*\{[^}]*border-top:/s);
  assert.match(wxss, /@media\s*\(max-width:\s*350px\)/);
});

async function openCart(row) {
  const writes = [];
  let page;
  const wx = {
    cloud: {
      async callFunction({ name, data }) {
        if (name === 'mp_syncCart') writes.push(data.items[0]);
        return { result: { success: true, data: name === 'mp_getCartList' ? [
          { _id: 'item', quantity: 1, checked: false, priceCents: 32800, ...row }
        ] : [] } };
      }
    }
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    wx, require: createRequire(file), Page(value) { page = value; }
  });
  page.setData = patch => Object.assign(page.data, patch);
  await page.onShow();
  return { page, writes, item: page.data.cartItems[0] };
}

test('购物车分开呈现两层夹心，精简配件摘要不影响规格、数量和金额', async () => {
  const spec = {
    size: '6寸', filling: '草莓', filling2: '芋泥', card: '不需要',
    candle: '数字蜡烛', mention: '不需要', packaging: '礼盒', cream: '无需增量'
  };
  const { page, writes, item } = await openCart({ specData: spec });
  assert.equal(item.sizeText, '6寸');
  assert.equal(item.fillingText, '草莓');
  assert.equal(item.lowerText, '芋泥');
  assert.equal(item.accessoryText, '数字蜡烛 · 礼盒');
  assert.equal(page.data.selectedCount, 0);
  const event = { currentTarget: { dataset: { id: 'item' } } };
  page.toggleCheck(event);
  await page.increase(event);
  assert.equal(page.data.selectedCount, 2);
  assert.equal(page.data.totalPrice, '656.00');
  assert.deepEqual(writes[0].spec, spec);
  assert.equal(writes[0].quantity, 2);
});

test('旧规格保留选中的配件和原单层信息，无法解析时保留原文', async () => {
  const { item } = await openCart({ spec: '8寸 · 草莓 · 生日帽 · 无 · 手写贺卡 · 礼盒 · 加奶油' });
  assert.equal(item.fillingText, '草莓');
  assert.equal(item.lowerText, '');
  assert.equal(item.accessoryText, '生日帽 · 手写贺卡 · 礼盒 · 加奶油');
  const legacy = await openCart({ spec: '8寸 · 季节水果' });
  assert.equal(legacy.item.coreSpec, '8寸 · 季节水果');
  assert.equal(legacy.item.sizeText, undefined);
});
