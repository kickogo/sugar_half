'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadPage(relativePath, dependencies, runtime = {}) {
  let definition;
  const filename = path.join(ROOT, relativePath);
  const context = {
    console,
    Promise,
    setTimeout,
    clearTimeout,
    wx: runtime,
    Page(value) { definition = value; },
    require(request) {
      if (Object.prototype.hasOwnProperty.call(dependencies, request)) return dependencies[request];
      throw new Error(`Unexpected dependency: ${request}`);
    }
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  return definition;
}

function pageInstance(definition) {
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(update) {
      for (const [key, value] of Object.entries(update)) this.data[key] = value;
    }
  };
  return page;
}

test('my page replaces stale profile data with safe defaults when the current refresh fails', async () => {
  const account = { getProfile: async () => { throw new Error('offline'); } };
  const definition = loadPage('miniprogram/pages/my/my.js', {
    '../../services/staff': { getCapabilities: async () => ({ canUseStaffWorkbench: false }) },
    '../../services/public-content': { overview: async () => ({}) },
    '../../services/account': account
  });
  const page = pageInstance(definition);
  page._pageActive = true;
  page._profileSequence = 0;
  page.data.profile = { nickName: '旧昵称', avatarUrl: 'cloud://env/old.png', memberStatus: 'ACTIVE', scores: 99 };

  await page.loadProfileSummary();

  assert.equal(page.data.profile.nickName, '微信用户');
  assert.equal(page.data.profile.avatarUrl, '');
  assert.equal(page.data.profile.memberStatus, 'NONE');
  assert.equal(page.data.profile.scores, 0);
});

test('account settings ignores native callbacks after the page unloads', () => {
  let openSettingOptions;
  let modalOptions;
  let settingsLoads = 0;
  let deactivationSubmits = 0;
  const runtime = {
    openSetting(options) { openSettingOptions = options; },
    showModal(options) { modalOptions = options; },
    showToast() {}
  };
  const definition = loadPage('miniprogram/pages/account-settings/account-settings.js', {
    '../../services/account': {},
    '../../constants/storage-keys': { clearProjectStorage: async () => ({ cleared: [], failed: [] }) }
  }, runtime);
  const page = pageInstance(definition);
  page._active = true;
  page.loadSettings = () => { settingsLoads += 1; };
  page.submitDeactivation = () => { deactivationSubmits += 1; };

  page.onOpenSetting();
  page.onRequestDeactivation();
  page._active = false;
  openSettingOptions.success();
  openSettingOptions.fail();
  modalOptions.success({ confirm: true });

  assert.equal(settingsLoads, 0);
  assert.equal(deactivationSubmits, 0);
});
