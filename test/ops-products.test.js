'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { ENV_ID } = require('../miniprogram/services/cloud');

const admin = { role: 'admin', canUseStaffWorkbench: true };
const cake = { goodsId: 'cake', name: '柠檬蛋糕', status: 0, version: 4, priceCents: 8000 };
const image = { tempFiles: [{ tempFilePath: 'cake.jpg', size: 1000 }] };
const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });
const tick = () => new Promise(resolve => setImmediate(resolve));

function load(name, catalog = {}, runtime = {}) {
  const filename = path.resolve(__dirname, '../miniprogram/pages/product-' + name + '/product-' + name + '.js');
  const staff = { getCapabilities: async () => admin, isAccessError: () => false };
  const dialogs = [];
  const pickers = [];
  const messages = [];
  const wx = {
    showModal: options => dialogs.push(options),
    chooseMedia: options => pickers.push(options),
    showToast: options => messages.push(options.title),
    navigateBack() {},
    ...runtime
  };
  const context = {
    module: {}, wx, setTimeout, clearTimeout,
    Page(page) { context.page = page; },
    require(id) {
      if (id === '../../utils/catalog-maintenance') return require('../miniprogram/utils/catalog-maintenance');
      if (id === './spec-form') return require('../miniprogram/pages/product-edit/spec-form');
      if (id === '../../services/storage') return require('../miniprogram/services/storage');
      if (id === '../../services/staff') return staff;
      if (id === '../../services/catalog-admin') return { isAccessError: () => false, ...catalog };
      throw new Error('Unexpected dependency ' + id);
    }
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  const { page } = context;
  page.setData = patch => {
    for (const [key, value] of Object.entries(patch)) {
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
      const field = parts.pop();
      const target = parts.reduce((obj, k) => obj[k], page.data);
      target[field] = value;
    }
  };
  return { page, staff, dialogs, pickers, messages };
}

test('首屏和翻页避免重复请求，过期结果不覆盖新筛选，重复商品只保留一份', async () => {
  const requests = [];
  const { page } = load('management', {
    list: params => new Promise(resolve => requests.push({ params, resolve }))
  });
  const first = page.onLoad();
  page.onShow();
  await tick();
  page.onReachBottom();
  assert.equal(requests.length, 1);
  const fresh = page.onFilterTap(event({ value: '0' }));
  requests[1].resolve({ items: [cake], hasMore: true, nextCursor: 'page2' });
  await fresh;
  requests[0].resolve({ items: [] });
  await first;
  const more = page.onReachBottom();
  page.onReachBottom();
  assert.equal(requests.length, 3);
  assert.equal(requests[2].params.status, 0);
  assert.equal(requests[2].params.cursor, 'page2');
  requests[2].resolve({ items: [cake, { ...cake, goodsId: 'other' }, { ...cake, goodsId: 'other' }] });
  await more;
  assert.deepEqual(Array.from(page.data.items, row => row.goodsId), ['cake', 'other']);
  assert.equal(page.data.hasMore, false);
});

test('翻页失败后保留已加载商品和已提交搜索，手动重试有效', async () => {
  const requests = [];
  const { page } = load('management', {
    async list(params) {
      requests.push(params);
      if (requests.length === 3) throw new Error('读取失败');
      return { items: [cake], hasMore: true, nextCursor: 'next' };
    }
  });
  await page.onLoad();
  page.onKeywordInput(event({}, '柠檬'));
  await page.onSearch();
  page.onKeywordInput(event({}, '草莓'));
  await page.onReachBottom();
  await page.onReachBottom();
  assert.equal(requests.length, 3);
  assert.equal(page.data.loadMoreError, '读取失败');
  assert.equal(page.data.items.length, 1);
  await page.onRetryMore();
  assert.equal(requests[3].keyword, '柠檬');
  assert.equal(page.data.loadMoreError, '');
});

test('上下架确认防重，页面返回后旧确认失效，当前条件下上架后移出下架列表', async () => {
  const changes = [];
  const { page, dialogs } = load('management', {
    list: async () => ({ items: [cake] }),
    async setStatus(...args) { changes.push(args); return { status: 1, version: 5 }; }
  });
  await page.onLoad();
  page.onShow();
  await page.onFilterTap(event({ value: '0' }));
  const toggle = () => page.onToggleStatus(event({ id: 'cake' }));
  toggle();
  toggle();
  assert.equal(dialogs.length, 1);
  page.onHide();
  await page.onShow();
  toggle();
  dialogs[0].success({ confirm: true });
  assert.equal(changes.length, 0);
  dialogs[1].success({ confirm: false });
  toggle();
  await dialogs[2].success({ confirm: true });
  dialogs[2].success({ confirm: true });
  assert.deepEqual(changes, [['cake', 4, 1]]);
  assert.equal(page.data.listState, 'empty');
});

test('选图前后均需当前管理员权限，迟到回调和权限撤销都不会触发上传', async () => {
  let uploads = 0;
  const { page, pickers, staff } = load('edit', {}, { cloud: { uploadFile: () => { uploads++; } } });
  const choose = () => page.chooseImage(event({ slot: 'main' }));
  choose();
  assert.equal(pickers.length, 0);
  await page.onLoad();
  page.onShow();
  choose();
  choose();
  assert.equal(pickers.length, 1);
  page.onHide();
  await page.onShow();
  choose();
  await pickers[0].success(image);
  staff.getCapabilities = async () => ({ role: null, canUseStaffWorkbench: false });
  await pickers[1].success(image);
  assert.equal(uploads, 0);
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.uploading, false);
});

test('上传进行中不能重复选图或提交，离开页面后忽略上传结果', async () => {
  let finish;
  const { page, pickers } = load('edit', {}, {
    cloud: { uploadFile({ cloudPath, success }) {
      finish = () => success({ fileID: 'cloud://' + ENV_ID + '.' + cloudPath });
    } }
  });
  await page.onLoad();
  page.onShow();
  page.chooseImage(event({ slot: 'main' }));
  const uploading = pickers[0].success(image);
  await tick();
  assert.equal(page.data.uploading, true);
  page.chooseImage(event({ slot: 'main' }));
  assert.equal(pickers.length, 1);
  assert.equal(typeof finish, 'function');
  page.onHide();
  await page.onShow();
  finish();
  await uploading;
  assert.equal(page.data.form.imageUrl, '');
  assert.equal(page.data.dirty, false);
});

test('规格重复阻止提交，正确上传主图后保留双层夹心的八组规格和分值，保存返回前防重', async () => {
  const writes = [];
  const { page, pickers, messages } = load('edit', {
    async create(product) { writes.push(product); return { goodsId: 'cake', version: 1 }; }
  }, { cloud: { uploadFile: ({ cloudPath, success }) => success({ fileID: 'cloud://' + ENV_ID + '.' + cloudPath }) } });
  await page.onLoad();
  page.onFieldInput(event({ field: 'name' }, ' 柠檬蛋糕 '));
  page.onFieldInput(event({ field: 'priceYuan' }, '88.88'));
  page.chooseImage(event({ slot: 'main' }));
  await pickers[0].success(image);
  page.onAddOption(event({ key: 'size' }));
  page.onSpecInput(event({ key: 'size', index: 1, field: 'name' }, '标准'));
  await page.onSubmit();
  assert.match(messages.at(-1), /重复/);
  assert.equal(writes.length, 0);
  page.onSpecInput(event({ key: 'size', index: 1, field: 'name' }, '大号'));
  page.onSpecInput(event({ key: 'size', index: 1, field: 'priceYuan' }, '99.68'));
  await page.onSubmit();
  await page.onSubmit();
  page.onUnload();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].name, '柠檬蛋糕');
  assert.equal(writes[0].priceCents, 8888);
  assert.equal(Object.keys(writes[0].specConfig).length, 8);
  assert.equal(writes[0].specConfig.size[1].priceDeltaCents, 1080);
});

test('编辑使用加载时的版本，冲突后取消重载保留草稿，确认重载采用最新版本', async () => {
  let reads = 0;
  const writes = [];
  const { page, dialogs } = load('edit', {
    async get() {
      return { product: {
        ...cake, category: 'birthday', imageUrl: 'cloud://preview/product-images/main.jpg',
        version: 4 + reads++, specConfig: {
          size: [{ name: '标准', priceDeltaCents: 0 }], filling: ['无夹心'], card: ['无'],
          candle: ['无'], mention: ['无'], cream: [{ name: '标准', priceDeltaCents: 0 }],
          packaging: [{ name: '标准', priceDeltaCents: 0 }]
        }
      } };
    },
    async update(id, version) {
      writes.push([id, version]);
      throw Object.assign(new Error('商品已更新'), { code: 'VERSION_CONFLICT' });
    }
  });
  await page.onLoad({ id: 'cake' });
  page.onShow();
  page.onFieldInput(event({ field: 'name' }, '新柠檬蛋糕'));
  await page.onSubmit();
  assert.deepEqual(writes, [['cake', 4]]);
  assert.equal(page.data.submitError, '商品已更新');
  page.onRetryProduct();
  page.onRetryProduct();
  assert.equal(dialogs.length, 1);
  dialogs[0].success({ confirm: false });
  assert.equal(page.data.form.name, '新柠檬蛋糕');
  assert.equal(page.data.dirty, true);
  assert.equal(reads, 1);
  page.onRetryProduct();
  await dialogs[1].success({ confirm: true });
  assert.equal(page.data.version, 5);
  assert.equal(page.data.form.name, cake.name);
  assert.equal(page.data.dirty, false);
});

test('上传结果与指定桶不匹配时不污染主图，允许重新选择', async () => {
  const { page, pickers, messages } = load('edit', {}, {
    cloud: { uploadFile: ({ success }) => success({ fileID: 'cloud://other/product-images/fake.jpg' }) }
  });
  await page.onLoad();
  page.chooseImage(event({ slot: 'main' }));
  await pickers[0].success(image);
  assert.equal(page.data.form.imageUrl, '');
  assert.equal(page.data.dirty, false);
  assert.equal(page.data.uploading, false);
  assert.match(messages.at(-1), /存储路径/);
  page.chooseImage(event({ slot: 'main' }));
  assert.equal(pickers.length, 2);
});
