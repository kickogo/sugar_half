'use strict';
const benefitService = require('../../services/benefits');
const club = require('../../services/club');
const storeConfig = require('../../services/store-config');
const { benefitImage } = require('../../utils/club-qr');
const { initialShopContact, shopContactMethods } = require('../../utils/shop-contact');

const { openChild, showScores } = require('./navigation');

const TITLES = { store: '积分商城', benefits: '我的券', ledger: '积分明细', records: '兑换记录', rules: '积分规则' };

function dateText(time) {
  const date = new Date(Number(time) + 8 * 3600000);
  return Number(time) > 0 && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 16).replace('T', ' ') : '';
}

function periodOptions() {
  const date = new Date(Date.now() + 8 * 3600000);
  const values = ['全部时间'];
  for (let i = 0; i < 12; i++) {
    values.push(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  }
  return values;
}

const ERROR_TEXT = '加载失败，请稍后重试';
const BENEFIT_FILTERS = ['全部状态', '可使用', '已使用', '已过期', '已撤销', '已锁定'];
const LEDGER_FILTERS = ['全部类型', '收入', '支出', '冻结', '解冻'];
const STATUS_TEXT = {
  LOCKED: '已锁定',
  ACTIVE: '可使用',
  USED: '已使用',
  EXPIRED: '已过期',
  REVOKED: '已撤销',
  active: '可使用',
  used: '已使用',
  expired: '已过期'
};

const POINTS_MALL_IMAGES = Object.freeze({
  '10元代金券|300': '/image/points_mall/代金券_10_300积分.png',
  '20元代金券|600': '/image/points_mall/代金券_20_600积分.png',
  '30元代金券|900': '/image/points_mall/代金券_30_900积分.png',
  '50元代金券|1200': '/image/points_mall/代金券_50_1200积分.png',
  '8寸蛋糕8.8折代金券|1500': '/image/points_mall/8寸蛋糕8.8折代金券_1500积分.png',
  '8折代金券|2000': '/image/points_mall/8折代金券_2000积分.png'
});

function points(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizeStoreItem(item) {
  if (!item || typeof item !== 'object') return item;
  const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, '') : '';
  const requiredScores = points(item.requiredScores);
  const localImage = POINTS_MALL_IMAGES[`${title}|${requiredScores}`];
  // 旧商品仅为已知券图排印面额。新版金额、单位和使用条件取自服务端。
  const face = localImage && /^(.*?)(\d+(?:\.\d+)?)(元|折)代金券$/.exec(title);
  const hasFace = Number.isFinite(item.faceValue) && item.faceValue > 0 && ['元', '折'].includes(item.faceUnit);
  const sku = item.scoreItemId || item._id;
  const cake = sku === 'club_005' ? '/image/goods/商品_08.jpg' : sku === 'club_006' ? '/image/goods/商品_03.jpg' : '';
  return {
    ...item,
    kind: item.kind || 'coupon',
    faceValue: hasFace ? item.faceValue : face ? face[2] : '',
    faceUnit: hasFace ? item.faceUnit : face ? face[3] : '',
    faceLabel: face && face[1] ? face[1] : '代金券',
    cup: sku === 'club_007' && !item.imageUrl,
    random: !!cake || sku === 'club_007',
    stock: points(item.stock),
    requiredScores,
    soldOut: item.stock != null && Number(item.stock) <= 0,
    imageUrl: localImage || item.imageUrl || cake
  };
}

function ledgerRow(item) {
  if (!item || typeof item._id !== 'string' || !item._id || !Number.isSafeInteger(item.scoresChange)
    || !dateText(item.createdAt)) throw new Error(ERROR_TEXT);
  const { type, scoresChange } = item;
  let statusText = scoresChange > 0 ? '收入' : scoresChange < 0 ? '支出' : '无变动';
  if (type === 'freeze') statusText = '冻结';
  if (type === 'unfreeze') statusText = '解冻';
  return {
    id: item._id, title: typeof item.title === 'string' && item.title || '积分变动',
    timeText: dateText(item.createdAt), statusText,
    changeText: (scoresChange > 0 ? '+' : '') + scoresChange,
    income: scoresChange > 0
  };
}

function readListPayload(result) {
  if (!result || result.success !== true) return null;
  const payload = result.data;
  if (Array.isArray(payload)) {
    return { items: payload, nextCursor: null, hasMore: false };
  }
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.items)) return null;
  return {
    items: payload.items,
    nextCursor: typeof payload.nextCursor === 'string' && payload.nextCursor ? payload.nextCursor : null,
    hasMore: payload.hasMore === true && typeof payload.nextCursor === 'string' && Boolean(payload.nextCursor)
  };
}

function uniqueBy(items, key) {
  const seen = new Set();
  return items.filter(item => {
    const value = item && item[key];
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function normalizeBenefit(item) {
  if (!item || typeof item.benefitCode !== 'string' || !item.benefitCode.trim()) return null;
  const snapshot = item.itemSnapshot && typeof item.itemSnapshot === 'object'
    ? item.itemSnapshot
    : {};
  const status = typeof item.status === 'string' ? item.status : '';
  const reward = normalizeStoreItem({ ...snapshot, ...item });
  return {
    id: item._id || '',
    benefitCode: item.benefitCode,
    requiredScores: reward.requiredScores,
    timeText: dateText(item.createdAt),
    title: reward.title || '积分权益',
    desc: reward.desc || '',
    imageUrl: reward.imageUrl,
    cup: reward.cup,
    faceValue: reward.faceValue,
    faceUnit: reward.faceUnit,
    expiresAt: Number(item.expiresAt) || 0,
    expiresText: dateText(item.expiresAt).slice(0, 10),
    usable: status === 'ACTIVE' || status === 'active',
    statusText: Object.prototype.hasOwnProperty.call(STATUS_TEXT, status) ? STATUS_TEXT[status] : '状态未知'
  };
}

Page({
  data: {
    ...initialShopContact,
    activeTab: 'store',
    storeName: '甜讯 ToSweet',
    categories: [
      { key: 'all', label: '全部' }, { key: 'available', label: '我能兑换' },
      { key: 'coupon', label: '券/码' }, { key: 'goods', label: '商品' }, { key: 'card', label: '权益卡' }
    ],
    category: 'all',
    visibleItems: [],
    months: [],
    period: 0,
    filter: 0,
    recordLabels: BENEFIT_FILTERS,
    clubEnabled: null,
    clubError: false,
    displayRows: [],
    store: [],
    benefits: [],
    benefitPass: null,
    userScores: null,
    scoresLoading: false,
    loading: false,
    loadingMore: false,
    hasMore: true,
    nextCursor: null,
    benefitsLoading: false,
    benefitsLoadingMore: false,
    benefitsHasMore: true,
    benefitsCursor: null,
    error: '',
    benefitsError: '',
    scoresError: '',
    redeeming: false
  },

  onLoad(options = {}) {
    const activeTab = Object.keys(TITLES).includes(options.view) ? options.view : 'store';
    this._fromScores = activeTab === 'rules' && options.from === 'scores';
    this.setData({ activeTab, months: periodOptions() });
  },

  onShow() {
    this._hidden = false;
    this._visit = {};
    this.setData({ redeeming: Boolean(this._writing) });
    if (this._returnView) {
      this.setTab(this._returnView);
      this._returnView = null;
    } else {
      this.updateTitle();
    }
    const { activeTab } = this.data;
    if (activeTab === 'rules' || activeTab === 'ledger') return this.loadClubView();
    if (activeTab !== 'store') return this.loadBenefits();
    return this.loadShop();
  },

  async loadClubView() {
    const visit = this._visit;
    if (!visit || visit.checkingClub) return;
    visit.checkingClub = true;
    this.setData({
      clubEnabled: null, clubError: false, userScores: null, scoresError: '',
      displayRows: [], benefits: [], benefitsHasMore: false, benefitsError: ''
    });
    try {
      const summary = await club.summary();
      if (visit !== this._visit) return;
      if (!summary || typeof summary.enabled !== 'boolean') throw new Error(ERROR_TEXT);
      const clubEnabled = summary.enabled;
      if (this.data.activeTab === 'rules') {
        this.setData({ clubEnabled });
        return;
      }
      if (clubEnabled && points(summary.scores) === null) throw new Error(ERROR_TEXT);
      this.setData({ clubEnabled, filter: 0, recordLabels: clubEnabled ? LEDGER_FILTERS : BENEFIT_FILTERS });
      if (!clubEnabled) return Promise.all([this.loadUserScores(), this.loadBenefits()]);
      this.setData({ userScores: points(summary.scores), scoresLoading: false });
      return this.loadBenefits();
    } catch (_) {
      if (visit === this._visit) this.setData({ clubError: true });
    } finally {
      visit.checkingClub = false;
    }
  },

  loadShop() {
    const visit = this._visit;
    this.setData({ storeName: '甜讯 ToSweet' });
    storeConfig.getPublic().then(config => {
      if (this._visit === visit && typeof config.name === 'string' && config.name.trim()) {
        this.setData({ storeName: config.name });
      }
    }).catch(() => { /* 未取得门店名称时仍可浏览积分商品。 */ });
    return this.load();
  },

  onHide() {
    this._hidden = true;
    this.closeBenefit();
    this.closeShopContact();
    this._visit = null;
    this._storeRead = this._scoreRead = this._benefitsRead = this._confirm = null;
    if (this._loadingShown) {
      wx.hideLoading();
      this._loadingShown = false;
    }
  },

  onUnload() { this.onHide(); },
  ...shopContactMethods,

  updateTitle() {
    if (typeof wx.setNavigationBarTitle === 'function') wx.setNavigationBarTitle({ title: TITLES[this.data.activeTab] });
  },

  openView(e) {
    const view = e.currentTarget.dataset.view;
    if (Object.keys(TITLES).includes(view) && view !== this.data.activeTab) {
      if (view === 'rules') openChild(this, '/pages/scores/scores?view=rules');
      else showScores(this, view);
    }
  },

  openRedemption() { openChild(this, '/pages/gifts/gifts?view=promo'); },
  goOrder() { wx.switchTab({ url: '/pages/goods/goods' }); },
  openStore() { wx.navigateTo({ url: '/pages/stores/stores' }); },

  filterShop() {
    const { store, category, userScores } = this.data;
    const visibleItems = category === 'all' ? [] : store.filter(item => {
      if (category === 'available') {
        return userScores !== null && item.stock > 0 && item.requiredScores > 0 && item.requiredScores <= userScores;
      }
      return item.kind === category;
    });
    this.setData({ visibleItems });
  },

  onCategory(e) {
    const category = e.currentTarget.dataset.category;
    if (!this.data.categories.some(item => item.key === category)) return;
    this.setData({ category });
    this.filterShop();
  },

  onPicker(e) {
    const key = e.currentTarget.dataset.key;
    if (key !== 'period' && key !== 'filter') return;
    const value = Number(e.detail.value);
    const range = key === 'period' ? this.data.months : this.data.recordLabels;
    if (!Number.isInteger(value) || value < 0 || value >= range.length) return;
    this.setData({ [key]: value });
    this.filterRows();
  },

  filterRows() {
    const { activeTab, benefits, months, period, filter, recordLabels, clubEnabled } = this.data;
    if (activeTab !== 'ledger' && activeTab !== 'records') return;
    // 旧服务只有券快照，不能用它推算收入或退款。流水只保留已筛选的展示字段。
    const ledger = activeTab === 'ledger' && clubEnabled;
    const rows = benefits.filter(item =>
      (ledger || activeTab !== 'ledger' || item.requiredScores > 0) &&
      (!period || item.timeText.startsWith(months[period])) &&
      (!filter || item.statusText === recordLabels[filter])
    );
    const displayRows = ledger ? rows : rows.map(({ id, title, timeText, requiredScores, statusText }, index) => ({
      id: id || 'row-' + index, title, timeText, requiredScores, statusText
    }));
    this.setData({ displayRows });
  },

  onTabTap(e) {
    this.setTab(e.currentTarget.dataset.tab);
  },

  setTab(tab) {
    if (tab !== 'store' && tab !== 'benefits') return;
    this.closeBenefit();
    this.setData({ activeTab: tab });
    this.updateTitle();
    if (typeof wx.pageScrollTo === 'function') wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },

  onReturnStore() {
    this.setTab('store');
    return this.loadShop();
  },

  moreRows() { return this.onReachBottom(); },
  onReachBottom() {
    if (this.data.activeTab === 'store') return this.load(false);
    if (this.data.activeTab !== 'rules') return this.loadBenefits(false);
  },

  onShowBenefit(e) {
    if (this._hidden || this.data.activeTab !== 'benefits' || this.data.benefitPass) return;
    const item = this.data.benefits.find(row => row.benefitCode === e.currentTarget.dataset.code);
    if (!item || !item.usable) return;
    const { title, benefitCode, expiresAt, expiresText } = item;
    if (expiresAt && expiresAt <= Date.now()) return this.expireBenefit();
    // 仅在出示时生成二维码。分组只影响排版，历史券保留原有长度和大小写。
    const groups = /^TS[A-F0-9]{24}$/.test(benefitCode)
      ? ['TS', ...benefitCode.slice(2).match(/.{4}/g)] : [benefitCode];
    let qr = '';
    try { qr = benefitImage(benefitCode); } catch (_) { /* 保留手输券号。 */ }
    this.setData({ benefitPass: { title, expiresText, codeText: groups.join(' '), qr } });
    if (expiresAt) this.watchBenefitExpiry(expiresAt);
  },

  onTicketMove() {},

  expireBenefit() {
    this.closeBenefit();
    wx.showToast({ title: '这张券已过期', icon: 'none' });
    return this.loadBenefits();
  },

  watchBenefitExpiry(expiresAt) {
    if (this._hidden || !this.data.benefitPass) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) return this.expireBenefit();
    // 有效期可能长于系统定时器的最大延迟。
    const timer = this._passTimer = setTimeout(() => {
      if (this._passTimer === timer) this.watchBenefitExpiry(expiresAt);
    }, Math.min(remaining, 2147483647));
  },

  onBenefitImageError() {
    if (this.data.benefitPass) this.setData({ benefitPass: { ...this.data.benefitPass, qr: '' } });
  },

  closeBenefit() {
    if (this._passTimer != null) clearTimeout(this._passTimer);
    this._passTimer = null;
    if (this.data.benefitPass) this.setData({ benefitPass: null });
  },

  async load(reset = true) {
    if (this._hidden || (!reset && (this.data.loading || this.data.loadingMore || this.data.error || !this.data.hasMore))) return;
    const request = this._storeRead = {};
    this.setData(reset
      ? { loading: true, loadingMore: false, error: '', store: [], nextCursor: null, hasMore: true }
      : { loadingMore: true, error: '' });

    const auxiliaryLoads = reset
      ? Promise.all([this.loadUserScores(), this.loadBenefits(true)])
      : Promise.resolve();

    try {
      const response = await benefitService.listStore(reset ? undefined : this.data.nextCursor);
      if (request !== this._storeRead) return;
      const result = response && response.result;
      const payload = readListPayload(result);
      if (!payload) throw Object.assign(new Error(ERROR_TEXT), { code: result && result.code });

      const incoming = payload.items.map(normalizeStoreItem);
      const merged = reset ? incoming : this.data.store.concat(incoming);
      this.setData({
        store: uniqueBy(merged, '_id'),
        loading: false,
        loadingMore: false,
        nextCursor: payload.nextCursor,
        hasMore: payload.hasMore
      });
      this.filterShop();
    } catch (error) {
      if (request !== this._storeRead) return;
      console.error('[scores] store load failed', { code: error && error.code, message: error && error.message });
      this.setData({ loading: false, loadingMore: false, error: ERROR_TEXT });
    }

    await auxiliaryLoads;
  },

  async loadUserScores() {
    if (this._hidden) return;
    const request = this._scoreRead = {};
    this.setData({ scoresLoading: true, scoresError: '', userScores: null });
    try {
      const response = await benefitService.balance();
      if (request !== this._scoreRead) return;
      const result = response && response.result;
      if (!result || result.success !== true || !result.data || points(result.data.scores) === null) {
        throw new Error('invalid getUserInfo response');
      }
      this.setData({
        userScores: points(result.data.scores),
        scoresLoading: false,
        scoresError: ''
      });
      this.filterShop();
    } catch (error) {
      if (request !== this._scoreRead) return;
      console.error('[scores] score balance load failed', { message: error && error.message });
      this.setData({ scoresLoading: false, scoresError: '积分余额暂时无法加载', userScores: null });
    }
  },

  async loadBenefits(reset = true) {
    const ledger = this.data.activeTab === 'ledger';
    if (ledger && this.data.clubEnabled === null) return;
    const useLedger = ledger && this.data.clubEnabled;
    if (this._hidden || (!reset && (this.data.benefitsLoading || this.data.benefitsLoadingMore ||
        this.data.benefitsError || !this.data.benefitsHasMore))) return;
    const request = this._benefitsRead = {};
    if (reset) this.closeBenefit();
    this.setData(reset
      ? { benefitsLoading: true, benefitsLoadingMore: false, benefitsError: '', benefits: [], displayRows: [], benefitsCursor: null, benefitsHasMore: true }
      : { benefitsLoadingMore: true, benefitsError: '' });
    try {
      const cursor = reset ? undefined : this.data.benefitsCursor;
      const result = useLedger
        ? { success: true, data: await club.ledger(cursor) }
        : (await benefitService.listBenefits(cursor) || {}).result;
      if (request !== this._benefitsRead) return;
      const payload = readListPayload(result);
      if (!payload) throw Object.assign(new Error(ERROR_TEXT), { code: result && result.code });

      const items = this.data.activeTab === 'records'
        ? payload.items.filter(row => row.source !== 'offer')
        : payload.items;
      const incoming = items.map(useLedger ? ledgerRow : normalizeBenefit);
      const merged = reset ? incoming : this.data.benefits.concat(incoming);
      this.setData({
        benefits: uniqueBy(merged, useLedger ? 'id' : 'benefitCode'),
        benefitsCursor: payload.nextCursor,
        benefitsHasMore: payload.hasMore && cursor !== payload.nextCursor,
        benefitsLoading: false,
        benefitsLoadingMore: false
      });
      this.filterRows();
    } catch (_) {
      if (request !== this._benefitsRead) return;
      this.setData({ benefitsLoading: false, benefitsLoadingMore: false, benefitsError: ERROR_TEXT });
    }
  },

  checkReward(id) {
    const { store, userScores, scoresLoading, scoresError } = this.data;
    const item = store.find(row => row._id === id);
    let title;
    if (scoresLoading) title = '积分余额加载中，请稍后';
    else if (scoresError || points(userScores) === null) title = '积分余额暂不可用，请重试';
    else if (!item || !item.requiredScores) title = '兑换信息异常，请刷新';
    else if (item.soldOut) title = '该券已兑完';
    else if (!(item.stock > 0) || typeof item.title !== 'string' || !item.title.trim()) title = '兑换信息异常，请刷新';
    else if (userScores < item.requiredScores) title = '积分不足';
    if (!title) return item;
    wx.showToast({ title, icon: 'none' });
  },

  redeem(e) {
    if (this._hidden || this._confirm || this._writing || this.data.redeeming || this.data.activeTab !== 'store') return;
    const selected = e.currentTarget.dataset.item;
    const item = selected && this.checkReward(selected._id);
    if (!item) return;
    const prompt = this._confirm = {};
    wx.showModal({
      title: '确认兑换',
      content: '兑换“' + item.title + '”需要 ' + item.requiredScores + ' 积分。' + (item.desc || ''),
      confirmText: '兑换',
      fail: () => { if (this._confirm === prompt) this._confirm = null; },
      success: result => {
        if (this._confirm !== prompt) return;
        this._confirm = null;
        if (!result.confirm || this.data.activeTab !== 'store') return;
        const current = this.checkReward(item._id);
        if (!current) return;
        if (current.requiredScores !== item.requiredScores || current.title !== item.title || current.desc !== item.desc) {
          return wx.showToast({ title: '兑换信息已更新，请重新选择', icon: 'none' });
        }
        return this.submitReward(item._id);
      }
    });
  },

  async submitReward(id) {
    if (this._hidden || this._writing) return;
    const requestId = 'wx-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
    const visit = this._visit;
    this._writing = true;
    this.setData({ redeeming: true });
    this._loadingShown = true;
    wx.showLoading({ title: '兑换中' });
    let code;
    let message = '结果未确认，请先查看我的券';
    try {
      const response = await benefitService.redeem(id, requestId);
      const result = response && response.result;
      if (result && result.success === true && result.data && typeof result.data.benefitCode === 'string') {
        code = result.data.benefitCode.trim();
      } else if (result && result.errMsg) {
        message = result.errMsg;
      }
    } catch (_) {
      // 网络异常时兑换可能已经到账，仅重新读取，不重放写入。
    } finally {
      this._writing = false;
      if (this._loadingShown) {
        wx.hideLoading();
        this._loadingShown = false;
      }
    }
    if (this._hidden) return;
    this.setData({ redeeming: false });
    const refresh = this.load();
    if (visit !== this._visit) return refresh;
    if (code) {
      wx.showModal({
        title: '兑换成功', content: '已放入「我的券」，到店可出示券码。', confirmText: '我的券', cancelText: '继续兑换',
        success: result => {
          if (result.confirm && visit === this._visit) {
            this.setTab('benefits');
          }
        }
      });
    } else {
      wx.showToast({ title: message, icon: 'none' });
    }
    return refresh;
  },

  retry() {
    return this.load();
  },

  retryBenefits() {
    return this.loadBenefits(true);
  },

  retryScores() {
    return this.loadUserScores();
  }
});
