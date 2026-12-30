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
      if (request === '../../utils/decoration') return require('../miniprogram/utils/decoration');
      if (request === '../../utils/shop-contact') return require('../miniprogram/utils/shop-contact');
      if (request === '../../services/club') return { summary: async () => ({ enabled: false }) };
      if (request === './benefit-summary') return { availableCoupons: async () => ({ available: 3 }) };
      if (request === './services-menu') return require('../miniprogram/pages/my/services-menu');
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

test('个人中心菜单用兑换记录替代任务中心，保留独立订单、资料和安全入口', () => {
  const routes = [];
  const page = pageInstance(loadPage('miniprogram/pages/my/my.js', {
    '../../services/staff': {}, '../../services/public-content': {}, '../../services/account': {}
  }, {
    navigateTo: ({ url }) => routes.push(url),
    switchTab: ({ url }) => routes.push('tab' + url)
  }));
  assert.deepEqual(page.data.menuItems.map(item => item.id), [7, 23, 3, 13, 4, 18, 10, 5]);
  assert.ok(page.data.menuItems.every(item => !/购物车|订单中心/.test(item.name)));
  for (const id of ['1', 2, '3', 4, '5', '6', 7, '8', 13, 17, 'unknown']) {
    page.onMenuTap({ currentTarget: { dataset: { id } } });
  }
  assert.deepEqual(routes, [
    '/pages/orders/orders', '/pages/addresses/addresses',
    '/pages/profile/profile', '/pages/account-settings/account-settings',
    '/pages/order-notice/order-notice', '/pages/business-licenses/business-licenses',
    '/pages/scores/scores?view=records', '/pages/scores/scores?view=records'
  ]);
});

test('个人中心电话客服仅拨打最新配置的号码，未配置或刷新失败时不拨号', async () => {
  const calls = [];
  const content = { overview: async () => ({customerServicePhone:'00001234567'}) };
  const page = pageInstance(loadPage('miniprogram/pages/my/my.js', {
    '../../services/staff': {}, '../../services/public-content': content, '../../services/account': {}
  }, {
    makePhoneCall: ({phoneNumber}) => calls.push(phoneNumber)
  }));
  page._pageActive = true;
  page._overviewSequence = 0;
  page.onPhoneTap();
  await page.loadPublicOverview();
  page.onPhoneTap();
  content.overview = async () => ({customerServicePhone:'00007654321'});
  await page.loadPublicOverview();
  page.onPhoneTap();
  content.overview = async () => { throw new Error('offline'); };
  await page.loadPublicOverview();
  page.onPhoneTap();
  assert.deepEqual(calls, ['00001234567', '00007654321']);
});

test('个人资料页编辑并保存生日、历法、性别、地区和推荐偏好', async () => {
  const saved = [];
  const initial = {
    nickName: '小甜', avatarUrl: '', memberStatus: 'ACTIVE', scores: 12,
    gender: 'female', birthday: '1992-02-29', birthdayCalendar: 'solar',
    region: '江苏省 苏州市', recommendations: false, phoneMasked: '138****8000'
  };
  const account = {
    async getProfile() { return { ...initial }; },
    async updateProfile(value) { saved.push({ ...value }); return { ...initial, ...value }; }
  };
  const page = pageInstance(loadPage('miniprogram/pages/profile/profile.js', {
    '../../services/account': account,
    '../../services/storage': require('../miniprogram/services/storage'),
    '../../utils/shop-contact': require('../miniprogram/utils/shop-contact')
  }, { showToast() {}, navigateBack() {} }));
  page.setData = patch => {
    for (const [key, value] of Object.entries(patch)) {
      if (key.startsWith('profile.')) page.data.profile[key.slice(8)] = value;
      else page.data[key] = value;
    }
  };
  await page.onLoad();
  assert.equal(page.data.genderIndex, 1);
  assert.equal(page.data.birthdayText, '1992年2月29日');
  assert.equal(page.data.profile.phoneMasked, '138****8000');
  page.onGenderChange({ detail: { value: 2 } });
  page.onBirthdayCalendar({ currentTarget: { dataset: { calendar: 'lunar' } } });
  assert.equal(page.data.profile.birthday, '1992-02-29');
  page.onBirthdayPick({ currentTarget: { dataset: { field: 'month' } }, detail: { value: 7 } });
  page.onBirthdayPick({ currentTarget: { dataset: { field: 'day' } }, detail: { value: 29 } });
  assert.equal(page.data.profile.birthday, '1992-08-30');
  page.onRegionInput({ detail: { value: ' 江苏省 苏州市 木渎镇 ' } });
  page.onRecommendations({ detail: { value: true } });
  await page.onSubmit();
  assert.deepEqual(saved[0], {
    nickName: '小甜', gender: 'male', birthday: '1992-08-30', birthdayCalendar: 'lunar',
    region: '江苏省 苏州市 木渎镇', recommendations: true
  });
});

test('生日可清空；微信手机号绑定只交换一次授权 code 并显示脱敏号码', async () => {
  const boundCodes = [];
  let finishBinding;
  const account = {
    async getProfile() {
      return { nickName: '小甜', avatarUrl: '', memberStatus: 'NONE', scores: 0, birthday: '2000-05-04' };
    },
    async bindPhone(code) {
      boundCodes.push(code);
      return new Promise(resolve => {
        finishBinding = () => resolve({ nickName: '小甜', avatarUrl: '', memberStatus: 'NONE', scores: 0, phoneMasked: '139****2468' });
      });
    },
    async updateProfile(value) { return { ...value, nickName: '小甜', avatarUrl: '', memberStatus: 'NONE', scores: 0 }; }
  };
  const page = pageInstance(loadPage('miniprogram/pages/profile/profile.js', {
    '../../services/account': account,
    '../../services/storage': require('../miniprogram/services/storage'),
    '../../utils/shop-contact': require('../miniprogram/utils/shop-contact')
  }, { showToast() {} }));
  page.setData = patch => {
    for (const [key, value] of Object.entries(patch)) {
      if (key.startsWith('profile.')) page.data.profile[key.slice(8)] = value;
      else page.data[key] = value;
    }
  };
  await page.onLoad();
  page.onClearBirthday();
  assert.equal(page.data.profile.birthday, '');
  const binding = page.onGetPhoneNumber({ detail: { code: 'wx-single-use-code' } });
  await page.onGetPhoneNumber({ detail: { code: 'second-code' } });
  finishBinding();
  await binding;
  assert.deepEqual(boundCodes, ['wx-single-use-code']);
  assert.equal(page.data.profile.phoneMasked, '139****2468');
  assert.equal(JSON.stringify(page.data.profile).includes('wx-single-use-code'), false);
});

test('资料页提供可编辑字段，安全设置仅保留真实操作和门店联系弹窗', () => {
  const profile = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/profile/profile.wxml'), 'utf8');
  const settings = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/account-settings/account-settings.wxml'), 'utf8');
  const settingsCode = fs.readFileSync(path.join(ROOT, 'miniprogram/pages/account-settings/account-settings.js'), 'utf8');
  for (const field of ['open-type="chooseAvatar"', 'open-type="getPhoneNumber"', 'bindgetphonenumber="onGetPhoneNumber"',
    'onGenderChange', 'onBirthdayCalendar', 'onBirthdayPick', 'onRegionInput', 'onRecommendations', '保存个人资料']) {
    assert.ok(profile.includes(field), '个人资料缺少可用操作 ' + field);
  }
  for (const removed of ['性别设置暂未开放', '生日设置暂未开放', '地区设置暂未开放', '个性化推荐暂未开放']) {
    assert.equal(profile.includes(removed), false, removed);
  }
  assert.equal(settings.includes('open-type="contact"'), false);
  assert.match(settings, /bindtap="onShopContact"/);
  assert.match(settings, /shop-contact\.wxml/);
  assert.match(settingsCode, /title: '微信账号和登录设备'/);
  assert.equal(settingsCode.includes("title: '登录密码'"), false);
  assert.equal(settingsCode.includes("title: '登录设备管理'"), false);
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

test('手机号管理回到个人资料，微信设备管理说明交由微信设置', () => {
  const routes = [];
  const dialogs = [];
  const page = pageInstance(loadPage('miniprogram/pages/account-settings/account-settings.js', {
    '../../services/account': {
      getDeactivation: async () => null,
      requestDeactivation: async () => null
    },
    '../../constants/storage-keys': { clearProjectStorage: async () => ({ cleared: [], failed: [] }) },
    '../../utils/shop-contact': require('../miniprogram/utils/shop-contact')
  }, {
    navigateTo: ({ url }) => routes.push(url),
    showModal: options => dialogs.push(options),
    showToast() {}
  }));
  page._active = true;
  page.onSection({ currentTarget: { dataset: { key: 'mobile' } } });
  page.onSection({ currentTarget: { dataset: { key: 'wechat' } } });
  assert.deepEqual(routes, ['/pages/profile/profile']);
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].content, /微信.*设置.*登录过的设备/);
});
