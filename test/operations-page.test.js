'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const servicePath = path.join(root, 'miniprogram/services/staff.js');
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

function loadPage(service, wxOverrides = {}) {
  let definition;
  require.cache[servicePath] = { id: servicePath, filename: servicePath, loaded: true, exports: service };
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

test('all independent shells are registered, read-only placeholders', () => {
  const app = JSON.parse(read('miniprogram/app.json'));
  for (const page of ['product-management', 'store-settings', 'admin-management']) {
    const route = `pages/${page}/${page}`;
    assert.ok(app.pages.includes(route));
    assert.match(read(`miniprogram/pages/${page}/${page}.wxml`), /功能建设中/);
    assert.doesNotMatch(read(`miniprogram/pages/${page}/${page}.js`), /wx\.cloud\.callFunction|add\(|update\(|remove\(/);
  }
});

test.after(() => {
  delete global.Page;
  delete global.wx;
  delete require.cache[servicePath];
  delete require.cache[helperPath];
  delete require.cache[productPagePath];
});
