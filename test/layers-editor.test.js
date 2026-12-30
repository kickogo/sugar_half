'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const fs = require('node:fs');
const { toProduct, toForm, copyForm, defaultForm } = require('../miniprogram/pages/product-edit/spec-form');
const { cakeSpec, CATEGORIES } = require('../miniprogram/utils/catalog-maintenance');

function sample() {
  return {
    name: '甜杏蛋糕', priceCents: 23800, imageUrl: '/image/goods/商品_02.jpg', detailImageUrls: [],
    desc: '杏仁奶油', category: 'custom-cake', isRecommend: true, addonEnabled: false, addonPriceCents: null,
    specConfig: { ...cakeSpec(), filling: ['芋泥', '芒果'], filling2: ['草莓', '芋泥'] }
  };
}

function loadEditor(catalog) {
  const dialogs = [];
  const filename = path.resolve(__dirname, '../miniprogram/pages/product-edit/product-edit.js');
  const runtime = {
    module: {}, setTimeout, clearTimeout,
    wx: { showModal: opts => dialogs.push(opts), showToast() {}, navigateBack() {} },
    Page(page) { runtime.page = page; },
    require(id) {
      if (id === '../../services/catalog-admin') return { ...catalog, isAccessError: () => false };
      if (id === '../../services/staff') return { getCapabilities: async () => ({ role: 'admin', canUseStaffWorkbench: true }) };
      return require(path.resolve(path.dirname(filename), id));
    }
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), runtime, { filename });
  const { page } = runtime;
  page.setData = patch => {
    for (const [k,value] of Object.entries(patch)) {
      const keys = k.replace(/\[(\d+)\]/g, '.$1').split('.');
      const key = keys.pop();
      keys.reduce((obj, prop) => obj[prop], page.data)[key] = value;
    }
  };
  return { page, dialogs };
}
const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });

test('商品规格双层可选相同口味，各层独立校验并原样回读', () => {
  const product = sample();
  const form = toForm(product);
  assert.deepEqual(toProduct(form), product);
  assert.equal(defaultForm().doubleLayer, true);
  form.specConfig.filling2[0].name = '芋泥';
  assert.throws(() => toProduct(form), /下层夹馅存在重复/);
  form.specConfig.filling2 = [];
  assert.throws(() => toProduct(form), /下层夹馅至少/);
  form.specConfig.filling2 = Array.from({ length: 31 }, (_, i) => ({ name: String(i) }));
  assert.throws(() => toProduct(form), /最多添加/);
  form.doubleLayer = false;
  assert.throws(() => toProduct(form), /最多添加/);
});

test('旧商品编辑自动准备独立的第二层，保存前保留原记录', async () => {
  const product = sample();
  delete product.specConfig.filling2;
  const { page,dialogs } = loadEditor({ get: async () => ({ product }) });
  await page.onLoad({ id: 'cake', tab: 'spec' });
  assert.equal(page.data.specTab, true);
  assert.equal(page.data.categories[page.data.categoryIndex].id, product.category);
  assert.equal(page.data.form.doubleLayer, true);
  const { form } = page.data;
  assert.deepEqual(form.specConfig.filling2, form.specConfig.filling);
  page.onSpecInput(event({ key: 'filling2', index: 0, field: 'name' }, '榛果'));
  assert.equal(form.specConfig.filling[0].name, '芋泥');
  assert.equal(product.specConfig.filling2, undefined);
  assert.equal(toProduct(form).specConfig.filling2[0], '榛果');
  page.onCopyUpper();
  dialogs.shift().success({ confirm: false });
  assert.equal(form.specConfig.filling2[0].name, '榛果');
  page.onCopyUpper();
  dialogs.shift().success({ confirm: true });
  assert.equal(form.specConfig.filling2[0].name, '芋泥');
  assert.notEqual(form.specConfig.filling2[0], form.specConfig.filling[0]);
});

test('复制新增不复用版本或覆盖原商品，允许选择已有分类', async () => {
  const product = sample();
  const writes = [];
  const { page } = loadEditor({
    get: async id => { assert.equal(id, 'a/b'); return { product: { ...product, version: 99 } }; },
    create: async row => { writes.push(row); return { goodsId: 'copy', version: 1 }; }
  });
  await page.onLoad({ copyFrom: 'a%2Fb' });
  assert.equal(page.data.version, 0);
  assert.equal(page.data.goodsId, '');
  assert.equal(page.data.form.name, product.name + ' 副本');
  assert.equal(page.data.form.isRecommend, false);
  assert.deepEqual(copyForm(product).specConfig, page.data.form.specConfig);
  page.onCategoryChange(event({}, '0'));
  await page.onSubmit();
  page.onUnload();
  assert.equal(writes[0].category, CATEGORIES[0].id);
  assert.deepEqual(writes[0].specConfig, product.specConfig);
  assert.equal(product.category, 'custom-cake');
});

test('新建自动预选分类，仅在确认后从其他商品或模板复制规格，套用尺寸售价并保留图片', async () => {
  const { page, dialogs } = loadEditor({
    list: async () => ({ items: [{ name: '甜杏蛋糕', goodsId: 'cake' }] }),
    get: async () => ({ product: sample() })
  });
  await page.onLoad({ category: 'kids' });
  const { form } = page.data;
  Object.assign(form, { name: '新品', priceYuan: '18.00', imageUrl: 'demo.png' });
  assert.equal(form.category, 'kids');
  await page.onToggleSources();
  page.onUseSource(event({ id: 'cake' }));
  await dialogs.shift().success({ confirm: true });
  assert.deepEqual(toProduct(form).specConfig, sample().specConfig);
  assert.equal(form.priceYuan, '238.00');
  assert.equal(form.imageUrl, 'demo.png');
  page.onCakeTemplate();
  dialogs.shift().success({ confirm: false });
  assert.deepEqual(toProduct(form).specConfig, sample().specConfig);
  page.onCakeTemplate();
  dialogs.shift().success({ confirm: true });
  assert.deepEqual(toProduct(form).specConfig, cakeSpec());
  assert.equal(form.name, '新品');
});

test('隐藏后不使用旧的复制规格响应', async () => {
  let finish;
  const { page, dialogs } = loadEditor({
    list: async () => ({ items: [{ name: '甜杏蛋糕', goodsId: 'cake' }] }),
    get: () => new Promise(resolve => { finish = resolve; })
  });
  await page.onLoad({});
  page.onShow();
  await page.onToggleSources();
  page.onUseSource(event({ id: 'cake' }));
  const pending = dialogs.shift().success({ confirm: true });
  page.onHide();
  await page.onShow();
  finish({ product: sample() });
  await pending;
  assert.equal(page.data.dirty, false);
  assert.deepEqual(page.data.form.specConfig, defaultForm().specConfig);
});
