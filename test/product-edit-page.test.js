'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const staffPath = path.join(root, 'miniprogram/services/staff.js');
const catalogPath = path.join(root, 'miniprogram/services/catalog-admin.js');
const pagePath = path.join(root, 'miniprogram/pages/product-edit/product-edit.js');

function loadModule(catalogOverrides = {}, wxOverrides = {}) {
  let definition;
  require.cache[staffPath] = { id: staffPath, filename: staffPath, loaded: true, exports: { getCapabilities: () => Promise.resolve({ role: 'admin', canUseStaffWorkbench: true }), isAccessError: () => false } };
  require.cache[catalogPath] = { id: catalogPath, filename: catalogPath, loaded: true, exports: { isAccessError: () => false, ...catalogOverrides } };
  global.Page = value => { definition = value; };
  global.wx = { ...wxOverrides };
  delete require.cache[require.resolve(pagePath)];
  const exports = require(pagePath);
  return { definition, exports };
}

function pageFrom(definition) {
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) { Object.assign(this.data, patch); }
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

test('product form defaults to eight spec groups with two fillings and prices only allowed groups', () => {
  const { exports } = loadModule();
  const form = exports.defaultForm();
  Object.assign(form, {
    name: 'Cake', priceYuan: '12.80', imageUrl: 'cloud://env.product-images/main.jpg',
    detailImageUrls: ['cloud://env.product-images/detail.jpg'], desc: 'Fresh'
  });
  const product = exports.toProduct(form);
  assert.equal(product.priceCents, 1280);
  assert.deepEqual(Object.keys(product.specConfig).sort(), exports.SECTIONS.map(section => section.key).sort());
  assert.equal(typeof product.specConfig.size[0], 'object');
  assert.equal(typeof product.specConfig.packaging[0], 'object');
  assert.equal(typeof product.specConfig.cream[0], 'object');
  for (const key of ['filling', 'filling2', 'card', 'candle', 'mention']) assert.equal(typeof product.specConfig[key][0], 'string');
});

test('product form rejects invalid money, missing image and empty spec groups', () => {
  const { exports } = loadModule();
  const form = exports.defaultForm();
  form.name = 'Cake';
  assert.throws(() => exports.toProduct(form));
  form.priceYuan = '1.234';
  form.imageUrl = 'cloud://env.product-images/main.jpg';
  assert.throws(() => exports.toProduct(form));
  form.priceYuan = '1.00';
  form.specConfig.filling = [];
  assert.throws(() => exports.toProduct(form));
});

test('product form does not turn a malformed stored price into zero', () => {
  const { exports } = loadModule();
  const form = exports.toForm({
    name: 'Legacy cake', priceCents: null, imageUrl: 'cloud://env.product-images/main.jpg',
    detailImageUrls: [], category: 'birthday', desc: '', isRecommend: false,
    specConfig: exports.defaultForm().specConfig
  });
  assert.equal(form.priceYuan, '');
});

test('product form loads lossless legacy option prices and leaves malformed groups repairable', () => {
  const { exports } = loadModule();
  const storedSpecConfig = {
    size: [{ name: '6 inch', price: 12.5 }], filling: ['none'], card: ['none'], candle: ['none'], mention: ['none'],
    packaging: [{ name: 'box', priceDeltaCents: 200 }], cream: [{ name: 'standard', price: 0 }]
  };
  const legacy = exports.toForm({
    name: 'Legacy cake', priceCents: 1000, imageUrl: 'cloud://env.bucket/product-images/main.jpg',
    detailImageUrls: [], category: 'birthday', desc: '', isRecommend: false, specConfig: storedSpecConfig
  });
  assert.equal(legacy.specConfig.size[0].priceYuan, '22.50');
  assert.equal(legacy.specConfig.packaging[0].priceYuan, '2.00');

  const repairable = exports.toForm({
    name: 'Broken cake', priceCents: 1000, imageUrl: '', detailImageUrls: [], category: 'birthday',
    desc: '', isRecommend: false, specConfig: null
  });
  assert.equal(repairable.specConfig.size.length, 0);
  assert.equal(repairable.specConfig.filling.length, 0);
});

test('product editor ignores upload and save responses from an older page lifecycle', async () => {
  const upload = deferred();
  const navigations = [];
  const uploadModule = loadModule(
    {},
    { cloud: { uploadFile: () => upload.promise }, showToast() {} }
  );
  const uploadPage = pageFrom(uploadModule.definition);
  uploadPage._active = true;
  uploadPage._sequence = 1;

  const uploadPromise = uploadPage.uploadImage('image.jpg', 'main');
  uploadPage.deactivate();
  uploadPage._active = true;
  upload.resolve({ fileID: 'cloud://test-env.bucket/product-images/stale.jpg' });
  await uploadPromise;
  assert.equal(uploadPage.data.form.imageUrl, '');

  const save = deferred();
  const saveModule = loadModule(
    { create: () => save.promise },
    { showToast() {}, navigateBack: options => navigations.push(options) }
  );
  const savePage = pageFrom(saveModule.definition);
  savePage._active = true;
  savePage._sequence = 1;
  Object.assign(savePage.data, { authorized: true, loadState: 'success' });
  Object.assign(savePage.data.form, { name: 'Cake', priceYuan: '10.00', imageUrl: 'cloud://test-env.bucket/product-images/main.jpg' });

  const savePromise = savePage.onSubmit();
  savePage.deactivate();
  savePage._active = true;
  save.resolve({ goodsId: 'goods-1', version: 1 });
  await savePromise;

  assert.equal(savePage.data.goodsId, '');
  assert.deepEqual(navigations, []);
});

test('product editor freezes form mutations while a save is pending', () => {
  const { definition } = loadModule({}, { showToast() {} });
  const page = pageFrom(definition);
  page.data.submitting = true;
  page.data.form.name = 'Submitted name';

  page.onFieldInput({ currentTarget: { dataset: { field: 'name' } }, detail: { value: 'Late edit' } });
  page.onAddOption({ currentTarget: { dataset: { key: 'size' } } });
  page.onRemoveImage({ currentTarget: { dataset: { slot: 'main' } } });

  assert.equal(page.data.form.name, 'Submitted name');
  assert.equal(page.data.form.specConfig.size.length, 1);
  assert.equal(page.data.dirty, false);
});

test.after(() => {
  delete global.Page;
  delete global.wx;
  delete require.cache[staffPath];
  delete require.cache[catalogPath];
  delete require.cache[pagePath];
});
