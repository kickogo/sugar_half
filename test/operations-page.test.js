'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const servicePath = path.join(root, 'miniprogram/services/staff.js');
const catalogServicePath = path.join(root, 'miniprogram/services/catalog-admin.js');
const helperPath = path.join(root, 'miniprogram/utils/operations-page.js');
const productPagePath = path.join(root, 'miniprogram/pages/product-management/product-management.js');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function loadPage(service, wxOverrides = {}, catalogOverrides = {}) {
  let definition;
  require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: service };
  require.cache[catalogServicePath] = { id: catalogServicePath, filename: catalogServicePath, loaded: true, exports: {
    list: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
    isAccessError: () => false,
    ...catalogOverrides
  } };
  delete require.cache[helperPath];
  delete require.cache[productPagePath];
  global.Page = value => { definition = value; };
  global.wx = {
    showToast() {},
    navigateBack() {},
    switchTab() {},
    ...wxOverrides
  };
  require(productPagePath);
  const page = {
    ...definition,
    data: { ...definition.data },
    setData(patch) { Object.assign(this.data, patch); }
  };
  return page;
}

test('protected shell validates once on first display and clears state when hidden', async () => {
  let calls = 0;
  const page = loadPage({
    getCapabilities() {
      calls += 1;
      return Promise.resolve({ canUseStaffWorkbench: true, role: 'admin' });
    },
    isAccessError() { return false; }
  });
  page.onLoad();
  page.onShow();
  await flush();
  assert.equal(calls, 1);
  assert.equal(page.data.authorized, true);
  page.onHide();
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.capabilityState, 'idle');
});

test('protected shell rejects a malformed legacy staff capability', async () => {
  const exits = [];
  const page = loadPage({
    getCapabilities: () => Promise.resolve({ canUseStaffWorkbench: true, role: 'staff' }),
    isAccessError() { return false; }
  }, { navigateBack: options => exits.push(options.delta) });
  page.onLoad();
  await flush();
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.capabilityState, 'error');
  assert.deepEqual(exits, [1]);
});

test('protected shell ignores an authorization response received after hide', async () => {
  const pending = deferred();
  const page = loadPage({
    getCapabilities: () => pending.promise,
    isAccessError() { return false; }
  });
  page.onLoad();
  page.onHide();
  pending.resolve({ canUseStaffWorkbench: true, role: 'admin' });
  await flush();
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.capabilityState, 'idle');
});

test('protected shell revalidates on return and exits after role revocation', async () => {
  let calls = 0;
  const exits = [];
  const page = loadPage({
    getCapabilities() {
      calls += 1;
      return Promise.resolve(calls === 1
        ? { canUseStaffWorkbench: true, role: 'admin' }
        : { canUseStaffWorkbench: false, role: null });
    },
    isAccessError() { return false; }
  }, { navigateBack: options => exits.push(options.delta) });

  page.onLoad();
  page.onShow();
  await flush();
  assert.equal(page.data.authorized, true);

  page.onHide();
  page.onShow();
  await flush();
  assert.equal(calls, 2);
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.capabilityState, 'error');
  assert.deepEqual(exits, [1]);
});

test('product management ignores a status response from an older page lifecycle', async () => {
  const pending = deferred();
  const toasts = [];
  const page = loadPage({ getCapabilities: () => Promise.resolve({ canUseStaffWorkbench: true, role: 'admin' }), isAccessError: () => false },
    { showToast: options => toasts.push(options) }, { setStatus: () => pending.promise });
  page._active = true;
  page._statusSequence = 0;
  Object.assign(page.data, { authorized: true, items: [{ goodsId: 'goods-1', status: 0, version: 1 }], listState: 'success' });

  const operation = page.submitStatus(page.data.items[0], 1);
  page.deactivate();
  page._active = true;
  Object.assign(page.data, { authorized: true, items: [{ goodsId: 'newer', status: 0, version: 1 }], listState: 'success' });
  pending.resolve({ goodsId: 'goods-1', status: 1, version: 2 });
  await operation;

  assert.deepEqual(page.data.items.map(item => item.goodsId), ['newer']);
  assert.deepEqual(toasts, []);
});

test('product management keeps an unsubmitted search draft out of cursor pagination', async () => {
  const calls = [];
  const page = loadPage(
    { getCapabilities: () => Promise.resolve({ canUseStaffWorkbench: true, role: 'admin' }), isAccessError: () => false },
    {},
    { list: options => { calls.push(options); return Promise.resolve({ items: [], nextCursor: null, hasMore: false }); } }
  );
  page._active = true;
  page._listSequence = 0;
  page._statusSequence = 0;
  Object.assign(page.data, {
    authorized: true,
    queryKeyword: '',
    cursor: 'signed-cursor',
    hasMore: true,
    items: [{ goodsId: 'goods-1' }],
    listState: 'success'
  });

  page.onKeywordInput({ detail: { value: 'new draft' } });
  page.onReachBottom();
  await flush();

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { keyword: '', status: undefined, cursor: 'signed-cursor' });
});

test('independent settings shells remain placeholders while product management is live', () => {
  const app = JSON.parse(read('miniprogram/app.json'));
  for (const page of ['store-settings', 'admin-management']) {
    const route = `pages/${page}/${page}`;
    assert.ok(app.pages.includes(route));
    assert.match(read(`miniprogram/pages/${page}/${page}.wxml`), /功能建设中/);
    assert.doesNotMatch(read(`miniprogram/pages/${page}/${page}.js`), /wx\.cloud\.callFunction|add\(|update\(|remove\(/);
  }
  assert.ok(app.pages.includes('pages/product-management/product-management'));
  assert.doesNotMatch(read('miniprogram/pages/product-management/product-management.wxml'), /功能建设中/);
  assert.match(read('miniprogram/pages/product-management/product-management.js'), /catalog\.list/);
});

test.after(() => {
  delete global.Page;
  delete global.wx;
  delete require.cache[servicePath];
  delete require.cache[catalogServicePath];
  delete require.cache[helperPath];
  delete require.cache[productPagePath];
});
