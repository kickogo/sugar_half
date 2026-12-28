'use strict';
const benefitService = require('../../services/benefits');

const ERROR_TEXT = '加载失败，请稍后重试';
const STATUS_TEXT = {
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
  return {
    ...item,
    requiredScores,
    soldOut: item.stock != null && Number(item.stock) <= 0,
    imageUrl: localImage || item.imageUrl || ''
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
  const snapshot = item && item.itemSnapshot && typeof item.itemSnapshot === 'object'
    ? item.itemSnapshot
    : {};
  const status = item && typeof item.status === 'string' ? item.status : '';
  const reward = normalizeStoreItem({ ...snapshot, ...item });
  const expiresAt = Number(item && item.expiresAt);
  // 按门店所在的北京时间显示日期，避免接近午夜时差一天。
  const expiry = new Date(expiresAt + 8 * 3600000);
  return {
    ...item,
    title: reward.title || '积分权益',
    desc: reward.desc || '',
    imageUrl: reward.imageUrl,
    expiresText: expiresAt > 0 && Number.isFinite(expiry.getTime()) ? expiry.toISOString().slice(0, 10) : '',
    usable: status === 'ACTIVE' || status === 'active',
    statusText: STATUS_TEXT[status] || '状态未知'
  };
}

Page({
  data: {
    activeTab: 'store',
    store: [],
    benefits: [],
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

  onShow() {
    this._hidden = false;
    this._visit = {};
    this.setData({ redeeming: Boolean(this._writing) });
    return this.load();
  },

  onHide() {
    this._hidden = true;
    this._visit = null;
    this._storeRead = this._scoreRead = this._benefitsRead = this._confirm = null;
    if (this._loadingShown) {
      wx.hideLoading();
      this._loadingShown = false;
    }
  },

  onUnload() { this.onHide(); },

  onTabTap(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab !== 'store' && tab !== 'benefits') return;
    this.setData({ activeTab: tab });
  },

  onReachBottom() {
    if (this.data.activeTab === 'benefits') return this.loadBenefits(false);
    return this.load(false);
  },

  onShowBenefit(e) {
    const item = this.data.benefits.find(row => row.benefitCode === e.currentTarget.dataset.code);
    if (item && item.usable) wx.showModal({ title: item.title, content: '权益码：' + item.benefitCode, showCancel: false });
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
    } catch (error) {
      if (request !== this._scoreRead) return;
      console.error('[scores] score balance load failed', { message: error && error.message });
      this.setData({ scoresLoading: false, scoresError: '积分余额暂时无法加载', userScores: null });
    }
  },

  async loadBenefits(reset = true) {
    if (this._hidden || (!reset && (this.data.benefitsLoading || this.data.benefitsLoadingMore ||
        this.data.benefitsError || !this.data.benefitsHasMore))) return;
    const request = this._benefitsRead = {};
    this.setData(reset
      ? { benefitsLoading: true, benefitsLoadingMore: false, benefitsError: '', benefits: [], benefitsCursor: null, benefitsHasMore: true }
      : { benefitsLoadingMore: true, benefitsError: '' });
    try {
      const response = await benefitService.listBenefits(reset ? undefined : this.data.benefitsCursor);
      if (request !== this._benefitsRead) return;
      const result = response && response.result;
      const payload = readListPayload(result);
      if (!payload) throw Object.assign(new Error(ERROR_TEXT), { code: result && result.code });

      const incoming = payload.items.map(normalizeBenefit);
      const merged = reset ? incoming : this.data.benefits.concat(incoming);
      this.setData({
        benefits: uniqueBy(merged, 'benefitCode'),
        benefitsCursor: payload.nextCursor,
        benefitsHasMore: payload.hasMore,
        benefitsLoading: false,
        benefitsLoadingMore: false
      });
    } catch (error) {
      if (request !== this._benefitsRead) return;
      console.error('[scores] benefits load failed', { code: error && error.code, message: error && error.message });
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
      content: '兑换“' + item.title + '”需要 ' + item.requiredScores + ' 积分',
      confirmText: '兑换',
      fail: () => { if (this._confirm === prompt) this._confirm = null; },
      success: result => {
        if (this._confirm !== prompt) return;
        this._confirm = null;
        if (!result.confirm || this.data.activeTab !== 'store') return;
        const current = this.checkReward(item._id);
        if (!current) return;
        if (current.requiredScores !== item.requiredScores || current.title !== item.title) {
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
        title: '兑换成功', content: '权益码：' + code, confirmText: '我的券', cancelText: '继续兑换',
        success: result => { if (result.confirm && visit === this._visit) this.setData({ activeTab: 'benefits' }); }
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
