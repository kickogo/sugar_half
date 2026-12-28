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
      if (request === '../../utils/tiers') return require('../miniprogram/utils/tiers');
      if (request === '../../services/club') return { summary: async () => ({ enabled: false }) };
      if (request === './benefit-summary') return { availableCoupons: async () => ({ available: 3 }) };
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
  assert.equal(page.data.profileError, true);
  assert.equal(page.data.profileLoading, false);

  account.getProfile = async () => ({ nickName: '小甜', avatarUrl: 'cloud://env/new.png', memberStatus: 'ACTIVE', scores: 1380 });
  const retry = page.loadProfileSummary();
  assert.equal(page.data.profileError, false);
  assert.equal(page.data.profileLoading, true);
  await retry;
  assert.equal(page.data.profileLoading, false);
  assert.equal(page.data.profile.scores, 1380);

  const failedAvatar = url => page.onAvatarError({ currentTarget: { dataset: { url } } });
  failedAvatar('cloud://env/old.png');
  assert.equal(page.data.profile.avatarUrl, 'cloud://env/new.png');
  failedAvatar('cloud://env/new.png');
  assert.equal(page.data.profile.avatarUrl, '');
  assert.equal(page.data.profile.initial, '小');
  assert.equal(page.data.profile.scores, 1380);
});

test('个人中心返回时重读积分和营业信息，忽略旧请求和隐藏后的更新', async () => {
  const profiles = [];
  const overview = [];
  const page = pageInstance(loadPage('miniprogram/pages/my/my.js', {
    '../../services/staff': { getCapabilities: async () => ({ canUseStaffWorkbench: false }) },
    '../../services/public-content': { overview: () => new Promise(resolve => overview.push(resolve)) },
    '../../services/account': { getProfile: () => new Promise(resolve => profiles.push(resolve)) }
  }));
  const refresh = () => new Promise(resolve => setImmediate(resolve));
  page.onLoad();
  page.onShow();
  assert.equal(profiles.length, 1);
  assert.equal(overview.length, 1);
  page.onHide();
  page.onShow();
  profiles[1]({ nickName: '小甜', scores: 1380 });
  overview[1]({ customerServicePhone: '1001', businessHours: '10:00-20:00' });
  await refresh();
  profiles[0]({ nickName: '旧昵称', scores: 1680 });
  overview[0]({ customerServicePhone: '1002', businessHours: '09:00-21:00' });
  await refresh();
  assert.equal(page.data.profile.scores, 1380);
  assert.equal(page.data.businessHours, '10:00-20:00');
  page.onHide();
  page.onShow();
  page.onUnload();
  overview[2]({ customerServicePhone: '1003' });
  profiles[2]({ nickName: '旧昵称', scores: 999 });
  await refresh();
  assert.equal(page.data.customerServicePhone, '1001');
  assert.equal(page.data.profile.scores, 1380);
});

test('个人中心快捷操作与常用菜单接受数字和字符串编号，客服交由原生按钮', () => {
  const routes = [];
  const page = pageInstance(loadPage('miniprogram/pages/my/my.js', {
    '../../services/staff': {}, '../../services/public-content': {}, '../../services/account': {}
  }, {
    navigateTo: ({ url }) => routes.push(url),
    switchTab: ({ url }) => routes.push('tab' + url)
  }));
  assert.deepEqual(page.data.menuItems.map(item => item.id), [1, 23, 3, 17, 4, 18, 10, 5]);
  for (const id of ['1', 2, '3', 4, '5', '6', 7, '8', 'unknown']) {
    page.onMenuTap({ currentTarget: { dataset: { id } } });
  }
  assert.deepEqual(routes, [
    '/pages/orders/orders', 'tab/pages/cart/cart', '/pages/addresses/addresses',
    '/pages/profile/profile', '/pages/account-settings/account-settings',
    '/pages/order-notice/order-notice', '/pages/business-licenses/business-licenses'
  ]);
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
  page.data.deactivationState = 'empty';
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
