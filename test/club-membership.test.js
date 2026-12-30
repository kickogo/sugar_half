'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { TIERS } = require('../miniprogram/utils/tiers');

const pages = path.join(__dirname, '../miniprogram/pages');
const read = (name, ext) => fs.readFileSync(path.join(pages, name, name + '.' + ext), 'utf8');

function mount(name, options = {}) {
  const routes = [];
  const dialogs = [];
  const wx = {
    navigateTo: ({ url }) => routes.push(url),
    switchTab: ({ url }) => routes.push('tab' + url),
    showModal: data => dialogs.push(data),
    setNavigationBarTitle() {},
    ...options.wx
  };
  const services = {
    './services-menu': require('../miniprogram/pages/my/services-menu'),
    '../../services/benefits': { listBenefits: options.listBenefits },
    '../../services/account': { getProfile: options.getProfile },
    '../../services/staff': {}, '../../services/public-content': {},
    '../../constants/storage-keys': {}, '../../services/storage': {},
    '../../utils/tiers': require('../miniprogram/utils/tiers'),
    '../../utils/decoration': require('../miniprogram/utils/decoration'),
    '../../utils/club-qr': require('../miniprogram/utils/club-qr'),
    '../../utils/shop-contact': require('../miniprogram/utils/shop-contact'),
    '../../services/club': { summary: async () => ({ enabled: false }), ...options.club }
  };
  const summary = { exports: {} };
  const requireModule = key => {
    if (key.endsWith('/benefit-summary')) return summary.exports;
    assert.ok(Object.hasOwn(services, key), 'unapproved dependency ' + key);
    return services[key];
  };
  vm.runInNewContext(fs.readFileSync(path.join(pages, 'my/benefit-summary.js'), 'utf8'), {
    module: summary, require: requireModule
  });
  let page;
  vm.runInNewContext(read(name, 'js'), {
    wx, require: requireModule, setTimeout, clearTimeout, ...options.clock, Page(value) { page = value; }
  });
  page.setData = patch => Object.assign(page.data, patch);
  return { page, routes, dialogs };
}

const tap = dataset => ({ currentTarget: { dataset } });
const result = (items, nextCursor = null) => ({
  result: { success: true, data: { items, hasMore: Boolean(nextCursor), nextCursor } }
});

test('five tier previews preserve the planned benefits without changing account state or opening a payment route', () => {
  const { page, routes } = mount('my');
  assert.deepEqual(TIERS.map(row => row.name), ['初见', '相知', '心动', '告白', '热恋']);
  assert.deepEqual(TIERS.map(row => [row.threshold, row.discountText, row.rateText]), [
    [0, '日常价', '1 倍积分'], [30, '9.6 折', '1.2 倍积分'], [60, '9.5 折', '1.3 倍积分'],
    [100, '9.2 折', '1.5 倍积分'], [200, '8.8 折', '2 倍积分']
  ]);
  const profile = page.data.profile;
  page.onTier({ detail: { current: 2 } });
  assert.equal(page.data.tier.name, '心动');
  page.onTier(tap({ index: '4' }));
  page.onTier(tap({ index: '9' }));
  assert.equal(page.data.tier.name, '热恋');
  assert.equal(page.data.profile, profile);
  assert.equal('growth' in page.data, false);
  page.onRights(tap({ focus: 'discount' }));
  for (const id of [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]) page.onMenuTap(tap({ id }));
  assert.deepEqual(routes, [
    '/pages/member-center/member-center?view=rights&level=5&focus=discount',
    '/pages/scores/scores', '/pages/scores/scores?view=ledger', '/pages/scores/scores?view=benefits',
    '/pages/scores/scores?view=records', 'tab/pages/member-code/member-code', '/pages/collection/collection',
    '/pages/gifts/gifts?view=cards', '/pages/scores/scores?view=records',
    '/pages/gifts/gifts?view=promo', '/pages/member-center/member-center?view=cards',
    '/pages/member-center/member-center?view=balance', '/pages/stories/stories', '/pages/gifts/gifts?view=welcome', '/pages/gifts/gifts?view=redeem'
  ]);
});

test('member code reads account and active benefits, discards credentials and retries coupons independently', async () => {
  const requests = [];
  let accountCount = 0;
  const { page, routes } = mount('member-code', {
    getProfile: async () => { accountCount++; return { nickName: '莓', scores: 19, avatarUrl: '' }; },
    listBenefits: async cursor => {
      requests.push(cursor);
      if (requests.length === 3) return { result: { success: false } };
      if (requests.length === 4) return result([]);
      return cursor ? result([{ status: 'ACTIVE', benefitCode: 'secret-2', title: '代金券' }]) : result([
        { status: 'ACTIVE', benefitCode: 'secret-1', itemSnapshot: { title: '商品券', desc: '门店使用' } },
        { status: 'ACTIVE', benefitCode: 'secret-1' },
        { status: 'EXPIRED', benefitCode: 'secret-3' },
        { status: 'USED', benefitCode: 'secret-4' }
      ], 'page-2');
    }
  });
  await page.onShow();
  assert.equal(page.data.scores, 19);
  assert.equal(page.data.available, 2);
  assert.equal(page.data.coupons[0].title, '商品券');
  assert.doesNotMatch(JSON.stringify(page.data), /secret-/);
  await page.onRefreshCoupons();
  assert.equal(page.data.couponError, true);
  assert.equal(page.data.coupons.length, 0);
  await page.onRefreshCoupons();
  assert.equal(page.data.couponError, false);
  assert.equal(page.data.available, 0);
  assert.equal(accountCount, 1);
  page.onCoupons();
  assert.deepEqual(routes, ['/pages/scores/scores?view=benefits']);
});

test('会员码采用已发布的门店标志，内置横标替换为蛋糕图案，加载失败保留扫码', async () => {
  let logo = '/image/brand/logo-light.png';
  const { page } = mount('member-code', {
    wx: { getPublishedDecoration: () => ({ logo }) },
    getProfile: async () => ({ nickName: '甜' }), listBenefits: async () => result([])
  });
  await page.onShow();
  assert.equal(page.data.qrLogo, '/image/brand/mark.png');
  page.onHide();
  logo = 'wxfile://store/bakery.png';
  await page.onShow();
  assert.equal(page.data.qrLogo, logo);
  page.onLogoError();
  assert.equal(page.data.qrLogo, '/image/brand/mark.png');
  page.onLogoError();
  assert.equal(page.data.qrLogo, '');
  page.onHide();
});

test('hidden member page drops old profile and coupon responses and never follows stale cursors', async () => {
  const profiles = [], coupons = [];
  const { page } = mount('member-code', {
    getProfile: () => new Promise(resolve => profiles.push(resolve)),
    listBenefits: () => new Promise(resolve => coupons.push(resolve))
  });
  const first = page.onShow();
  await page.onRefreshCoupons();
  assert.equal(coupons.length, 1);
  page.onHide();
  const second = page.onShow();
  coupons[1](result([]));
  profiles[1]({ nickName: '新', scores: 24, avatarUrl: '' });
  await second;
  coupons[0](result([], 'old'));
  profiles[0]({ nickName: '旧', scores: 45, avatarUrl: '' });
  await first;
  assert.equal(coupons.length, 2);
  assert.equal(page.data.nickName, '新');
  assert.equal(page.data.scores, 24);
});

test('任务中心入口撤除后会员等级仍可从既有会员权益页查看，未将积分推算为会员', async () => {
  let calls = 0;
  const { page } = mount('member-center', {
    getProfile: async () => { calls++; return { scores: 800, memberStatus: 'ACTIVE' }; }
  });
  page.onLoad({ view: 'rights', level: '2' });
  await page.onShow();
  assert.equal(page.data.selected.name, '相知');
  page.onTier(tap({ level: '4' }));
  assert.equal(page.data.selected.name, '告白');
  assert.equal(calls, 0);
  page.onHide();
  page.onLoad({ view: 'tasks' });
  await page.onShow();
  assert.equal(page.data.view, 'rights');
  assert.equal(calls, 0);
  assert.equal('scores' in page.data, false);
});

test('unsupported account fields never capture data or make credential changes', () => {
  for (const name of ['my', 'member-center', 'member-code', 'profile', 'account-settings']) {
    assert.doesNotMatch(read(name, 'js') + read(name, 'wxml'), /demo-|演示|138\*|ts\.guest|ts\.profile|ts\.mobile|passwordSet/);
  }
  const { page, dialogs } = mount('account-settings');
  page._active = true;
  page.onSection(tap({ key: 'wechat' }));
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].content, /微信/);
  assert.match(read('profile', 'wxml'), /open-type="chooseAvatar"/);
});

test('余额和权益卡有独立说明，权益卡保留会员码入口和真实券入口', async () => {
  const { page, routes } = mount('member-center');
  for (const view of ['balance', 'cards']) {
    page.onLoad({ view });
    await page.onShow();
    assert.equal(page.data.view, view);
    assert.equal('scores' in page.data, false);
    page.onHide();
  }
  page.onMemberCode();
  page.onMyCoupons();
  assert.deepEqual(routes, ['tab/pages/member-code/member-code', '/pages/scores/scores?view=benefits']);
});

const current = (overrides = {}) => ({
  enabled: true, memberStatus: 'ACTIVE', level: 2, growth: 45, scores: 1780, balanceCents: 12345,
  offers: [], gifts: [], ...overrides
});

test('本人会员卡默认收起，第一次点击展开，再点进入当前预览档的权益页', async () => {
  const { page, routes } = mount('my', { club: { summary: async () => current() } });
  assert.equal(page.data.tierExpanded, false);
  page._pageActive = true;
  await page.loadMembership();
  assert.equal(page.data.currentImage, 1);
  page.onTier({ detail: { current: 1, source: '' } });
  assert.equal(page.data.tierExpanded, false);
  page.onTierCard(tap({ index: '1' }));
  assert.equal(page.data.tierExpanded, true);
  assert.deepEqual(routes, []);
  page.onTierCard(tap({ index: 1 }));
  assert.deepEqual(routes, ['/pages/member-center/member-center?view=rights&level=2&focus=all']);
});

test('手势切档只预览，收起回到本人等级，重新加载后按最新等级收起', async () => {
  let response = current({ level: 1, growth: 12 });
  const { page, routes } = mount('my', { club: { summary: async () => response } });
  page._pageActive = true;
  await page.loadMembership();
  page.onTier({ detail: { current: 1, source: 'touch' } });
  assert.equal(page.data.tierExpanded, true);
  assert.equal(page.data.tier.level, 2);
  assert.equal(page.data.member.tier.level, 1);
  assert.equal(page.data.member.growth, 12);
  assert.deepEqual(routes, []);
  page.onCollapseTier();
  assert.equal(page.data.tierExpanded, false);
  assert.equal(page.data.currentImage, 0);
  assert.equal(page.data.tier.level, 1);
  page.onTier({ detail: { current: 0, source: '' } });
  assert.equal(page.data.tierExpanded, false);
  page.onTier({ detail: { current: 4, source: 'touch' } });
  page.onTierCard(tap({ index: 4 }));
  assert.deepEqual(routes, ['/pages/member-center/member-center?view=rights&level=5&focus=all']);
  response = current({ level: 3, growth: 62 });
  await page.loadMembership();
  assert.equal(page.data.tierExpanded, false);
  assert.equal(page.data.currentImage, 2);
  assert.equal(page.data.tier.level, 3);
  assert.equal(page.data.member.growth, 62);
});

test('服务端等级独立于预览，刷新覆盖成长进度，无效数据不沿用个人资产', async () => {
  let response = current();
  const club = { summary: async () => response };
  const { page } = mount('my', { club });
  page._pageActive = true;
  await page.loadMembership();
  assert.equal(page.data.currentImage, 1);
  assert.equal(page.data.member.scores, 1780);
  assert.equal(page.data.member.balance, '123.45');
  assert.equal(page.data.member.steps, 5);
  assert.equal(page.data.member.progressPercent, 50);
  assert.equal(page.data.member.cardHint, '还差 15 成长值升级');
  assert.equal(page.data.member.progress, '再获 15 成长值，升至「心动」');
  page.onTier(tap({ index: 4 }));
  assert.equal(page.data.tier.level, 5);
  assert.equal(page.data.member.tier.level, 2);
  response = current({ growth: 60, level: 3, scores: 0 });
  await page.loadMembership();
  assert.equal(page.data.tier.level, 3);
  assert.equal(page.data.member.steps, 0);
  assert.equal(page.data.member.progressPercent, 0);
  response = current({ growth: 61, level: 3 });
  await page.loadMembership();
  assert.equal(page.data.member.progressPercent, 3);
  response = current({ growth: 220, level: 5 });
  await page.loadMembership();
  assert.equal(page.data.member.progress, '已达最高等级');
  assert.equal(page.data.member.cardHint, '已达最高等级');
  assert.equal(page.data.member.progressPercent, 100);
  response = current({ level: 15 });
  await page.loadMembership();
  assert.equal(page.data.clubError, true);
  assert.equal(page.data.member, null);
});

test('任务、余额和权益卡读同一成长资料，指定等级只改变展示规则', async () => {
  const { page, routes } = mount('member-center', { club: { summary: async () => current() } });
  for (const view of ['balance', 'cards', 'rights']) {
    page.onLoad({ view, level: view === 'rights' ? '4' : undefined });
    await page.onShow();
    assert.equal(page.data.selected.level, view === 'rights' ? 4 : 2);
    assert.equal(page.data.member.tier.level, 2);
    assert.equal(page.data.member.growth, 45);
    assert.equal(page.data.member.scores, 1780);
    page.onHide();
  }
  page.onGifts();
  page.onRedeem();
  assert.deepEqual(routes, ['/pages/gifts/gifts?view=cards', '/pages/gifts/gifts?view=redeem']);
});

function codePage(club) {
  let now = 100000;
  let timer;
  const clock = {
    Date: { now: () => now },
    setTimeout: (fn, ms) => { timer = { fn, ms }; return timer; },
    clearTimeout: id => { if (timer === id) timer = null; }
  };
  const { page } = mount('member-code', {
    clock, club: { summary: async () => current(), ...club },
    getProfile: async () => ({ nickName: '新', scores: 10, avatarUrl: '' }),
    listBenefits: async () => result([])
  });
  return {
    page, timer: () => timer,
    tick() { now += timer.ms; timer.fn(); }
  };
}

test('动态会员码过期立即清空，隐藏后不能回填，刷新阻止重复点击', async () => {
  let resolve, calls = 0;
  const { page, timer, tick } = codePage({
    code: async () => {
      if (++calls === 1) return { token: '001234567890', expiresAt: 130000 };
      return new Promise(done => { resolve = done; });
    }
  });
  await page.onShow();
  assert.equal(page.data.seconds, 30);
  assert.equal(page.data.token, '001234567890');
  assert.match(page.data.qr, /^data:image\//);
  for (let i = 0; i < 29; i++) tick();
  assert.equal(page.data.seconds, 1);
  tick();
  assert.equal(calls, 2);
  assert.equal(page.data.token, '');
  assert.equal(page.data.qr, '');
  await page.onRefreshCode();
  assert.equal(calls, 2);
  page.onHide();
  resolve({ token: '001234567891', expiresAt: 160000 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.token, '');
  assert.equal(timer(), null);
});

test('已过期、格式非法或超长有效期的会员码不会展示，重试和离开页面停表', async () => {
  const rows = [
    { token: '001234567890', expiresAt: 100000 },
    { token: 'dirty', expiresAt: 120000 },
    { token: '001234567890', expiresAt: 131000 },
    { token: '001234567890', expiresAt: 130000 }
  ];
  const { page, timer } = codePage({ code: async () => rows.shift() });
  await page.onShow();
  for (let i = 0; i < 3; i++) {
    assert.equal(page.data.codeError, true);
    assert.equal(page.data.qr, '');
    assert.equal(page.data.token, '');
    assert.equal(timer(), null);
    await page.onRefreshCode();
  }
  assert.equal(page.data.seconds, 30);
  assert.ok(timer());
  page.onUnload();
  assert.equal(timer(), null);
  assert.equal(page.data.token, '');
});

test('暂停或过期的会员不能请求会员码，可独立读取优惠券', async () => {
  for (const memberStatus of ['SUSPENDED', 'EXPIRED']) {
    let calls = 0;
    const { page } = codePage({ summary: async () => current({ memberStatus }), code: async () => calls++ });
    await page.onShow();
    await page.onRefreshCode();
    assert.equal(page.data.inactive, true);
    assert.equal(page.data.available, 0);
    assert.equal(calls, 0);
  }
});
