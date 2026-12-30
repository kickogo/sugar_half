'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { toProduct } = require('../miniprogram/pages/product-edit/spec-form');
const { cakeSpec } = require('../miniprogram/utils/catalog-maintenance');

const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });
const demo = {
  goodsId: 'berry', name: '莓果慕斯', priceCents: 28800, specConfig: cakeSpec(), category: 'kids',
  imageUrl: '/image/goods/商品_01.jpg', detailImageUrls: [], version: 3
};

async function load(runtime = {}, catalog = {}) {
  const filename = require.resolve('../miniprogram/pages/product-edit/product-edit');
  const dialogs = [], store = new Map();
  const context = {
    module: {}, setTimeout, clearTimeout,
    wx: {
      showToast() {}, showModal: options => dialogs.push(options),
      getStorageSync: key => store.get(key), setStorageSync: (key, value) => store.set(key, value),
      ...runtime
    },
    Page(page) { context.page = page; },
    require(id) {
      if (id === '../../services/catalog-admin') return {
        get: async () => ({ product: demo }), list: async () => ({ items: [demo] }),
        isAccessError: () => false, ...catalog
      };
      if (id === '../../services/staff') return { getCapabilities: async () => ({ role: 'admin', canUseStaffWorkbench: true }) };
      return require(path.resolve(path.dirname(filename), id));
    }
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  const { page } = context;
  page.setData = patch => {
    for (const [k, value] of Object.entries(patch)) {
      const keys = k.replace(/\[(\d+)\]/g, '.$1').split('.');
      const key = keys.pop();
      keys.reduce((obj, prop) => obj[prop], page.data)[key] = value;
    }
  };
  await page.onLoad({});
  page.onShow();
  return { page, dialogs, confirm: (confirm = true) => dialogs.shift().success({ confirm }) };
}

test('新增页选商品后按确认复制图片、商品资料及真实尺寸售价', async () => {
  const { page, confirm } = await load();
  await page.onToggleSources(event({ purpose: 'product' }));
  const select = () => page.onUseSource(event({ id: demo.goodsId }));
  select();
  await confirm(false);
  assert.equal(page.data.form.name, '');
  select();
  await confirm();
  const { form, goodsId, version } = page.data;
  assert.equal(form.name, '莓果慕斯 副本');
  assert.equal(form.category, demo.category);
  assert.equal(form.imageUrl, demo.imageUrl);
  assert.equal(form.specConfig.size[1].priceYuan, '328.00');
  assert.equal(goodsId, '');
  assert.equal(version, 0);
});

test('单尺寸同步售价，多尺寸仅允许逐项设置售价，起价自动重算，空价禁止提交', async () => {
  const { page } = await load();
  const { form } = page.data;
  Object.assign(form, { name: '莓果慕斯', imageUrl: demo.imageUrl });
  const price = value => page.onFieldInput(event({ field: 'priceYuan' }, value));
  price('328');
  assert.equal(form.specConfig.size[0].priceYuan, '328');
  page.onAddOption(event({ key: 'size' }));
  assert.equal(form.specConfig.size[1].priceYuan, '');
  page.onSpecInput(event({ key: 'size', field: 'name', index: 1 }, '小号'));
  assert.throws(() => toProduct(form), /售价/);
  page.onSpecInput(event({ key: 'size', field: 'priceYuan', index: 1 }, '238.88'));
  price('100');
  assert.equal(form.priceYuan, '238.88');
  assert.equal(toProduct(form).priceCents, 23888);
  assert.equal(toProduct(form).specConfig.size[0].priceDeltaCents, 8912);
  page.onRemoveOption(event({ key: 'size', index: 1 }));
  assert.equal(form.priceYuan, '328.00');
});

test('夹心组可套用到上下层，独立编辑，重名须确认覆盖，删除不影响表单', async () => {
  const { page, confirm, dialogs } = await load();
  const open = key => page.onOpenGroups(event({ key }));
  const save = () => { page.onGroupName(event({}, '春季口味')); return page.onSaveGroup(); };
  open('filling2');
  await save();
  assert.equal(page.data.groups.length, 1);
  assert.equal(page.data.groups[0].key, 'filling');
  page.onUseGroup(event({ target: 'both', index: 0 }));
  await confirm();
  assert.equal(page.data.showGroups, false);
  page.onSpecInput(event({ key: 'filling', index: 0, field: 'name' }, '抹茶'));
  assert.notEqual(page.data.form.specConfig.filling2[0].name, '抹茶');
  open('filling');
  await save();
  assert.equal(dialogs.length, 1);
  await confirm(false);
  assert.notEqual(page.data.groups[0].options[0].name, '抹茶');
  await save();
  await confirm();
  assert.equal(page.data.groups[0].options[0].name, '抹茶');
  open('card');
  await save();
  assert.match(page.data.groupError, /其他类型/);
  open('filling2');
  page.onDeleteGroup(event({ index: 0 }));
  await confirm();
  assert.equal(page.data.groups.length, 0);
  assert.equal(page.data.form.specConfig.filling[0].name, '抹茶');
});

test('套用尺寸组自动更新起售价，离开页面时丢弃未完成的保存反馈', async () => {
  const { page, confirm } = await load();
  const open = () => page.onOpenGroups(event({ key: 'size' }));
  const setPrice = price => page.onFieldInput(event({ field: 'priceYuan' }, price));
  setPrice('128.50');
  open();
  page.onGroupName(event({}, '迷你款'));
  await page.onSaveGroup();
  page.onCloseGroups();
  setPrice('199.00');
  open();
  page.onUseGroup(event({ target: 'size', index: 0 }));
  await confirm();
  assert.equal(page.data.form.priceYuan, '128.50');
  let finish;
  const late = await load({ writeAttribute: () => new Promise(resolve => { finish = resolve; }) });
  late.page.onOpenGroups(event({ key: 'filling' }));
  late.page.onGroupName(event({}, '常用'));
  const save = late.page.onSaveGroup();
  assert.equal(late.page.data.groupBusy, true);
  late.page.onHide();
  await late.page.onShow();
  finish();
  await save;
  assert.equal(late.page.data.showGroups, false);
  assert.equal(late.page.data.groupName, '');
  assert.equal(late.page.data.groupBusy, false);
});
