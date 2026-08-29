'use strict';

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

function normalizeStoreItem(item) {
  if (!item || typeof item !== 'object') return item;
  const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, '') : '';
  const requiredScores = Number(item.requiredScores);
  const localImage = POINTS_MALL_IMAGES[`${title}|${requiredScores}`];
  return {
    ...item,
    imageUrl: localImage || item.imageUrl || ''
  };
}

function readListPayload(result) {
  if (!result || !result.success) return null;
  const payload = result.data;
  if (Array.isArray(payload)) {
    return { items: payload, nextCursor: null, hasMore: false };
  }
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.items)) return null;
  return {
    items: payload.items,
    nextCursor: typeof payload.nextCursor === 'string' && payload.nextCursor ? payload.nextCursor : null,
    hasMore: payload.hasMore === true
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
  return {
    ...item,
    title: (item && item.title) || snapshot.title || '积分权益',
    statusText: STATUS_TEXT[status] || '状态未知'
  };
}

Page({
  data: {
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
    return this.load();
  },

  onReachBottom() {
    this.data.hasMore ? this.load(false) : this.loadBenefits(false);
  },

  async load(reset = true) {
    if (this.data.loading || this.data.loadingMore || (!reset && !this.data.hasMore)) return;
    this.setData(reset
      ? { loading: true, loadingMore: false, error: '', store: [], nextCursor: null, hasMore: true }
      : { loadingMore: true, error: '' });

    const auxiliaryLoads = reset
      ? Promise.all([this.loadUserScores(), this.loadBenefits(true)])
      : Promise.resolve();

    try {
      const response = await wx.cloud.callFunction({
        name: 'benefitService',
        data: {
          action: 'listStore',
          cursor: reset ? undefined : this.data.nextCursor,
          pageSize: 20
        }
      });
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
      console.error('[scores] store load failed', { code: error && error.code, message: error && error.message });
      this.setData({ loading: false, loadingMore: false, error: ERROR_TEXT });
    }

    await auxiliaryLoads;
  },

  async loadUserScores() {
    this.setData({ scoresLoading: true, scoresError: '', userScores: null });
    try {
      const response = await wx.cloud.callFunction({ name: 'getUserInfo', data: {} });
      const result = response && response.result;
      if (!result || !result.success || !result.data || !Number.isFinite(Number(result.data.scores))) {
        throw new Error('invalid getUserInfo response');
      }
      this.setData({
        userScores: Math.max(0, Math.trunc(Number(result.data.scores))),
        scoresLoading: false,
        scoresError: ''
      });
    } catch (error) {
      console.error('[scores] score balance load failed', { message: error && error.message });
      this.setData({ scoresLoading: false, scoresError: '积分余额暂时无法加载', userScores: null });
    }
  },

  async loadBenefits(reset = true) {
    if (this.data.benefitsLoading || this.data.benefitsLoadingMore || (!reset && !this.data.benefitsHasMore)) return;
    this.setData(reset
      ? { benefitsLoading: true, benefitsLoadingMore: false, benefitsError: '', benefits: [], benefitsCursor: null, benefitsHasMore: true }
      : { benefitsLoadingMore: true, benefitsError: '' });
    try {
      const response = await wx.cloud.callFunction({
        name: 'benefitService',
        data: {
          action: 'listBenefits',
          cursor: reset ? undefined : this.data.benefitsCursor,
          pageSize: 20
        }
      });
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
      console.error('[scores] benefits load failed', { code: error && error.code, message: error && error.message });
      this.setData({ benefitsLoading: false, benefitsLoadingMore: false, benefitsError: ERROR_TEXT });
    }
  },

  redeem(e) {
    const item = e.currentTarget.dataset.item;
    if (!item || this.data.redeeming) return;
    if (this.data.scoresLoading) {
      wx.showToast({ title: '积分余额加载中，请稍后', icon: 'none' });
      return;
    }
    if (this.data.scoresError) {
      wx.showToast({ title: '积分余额加载失败，请稍后重试', icon: 'none' });
      return;
    }
    if (this.data.userScores < item.requiredScores) {
      wx.showToast({ title: '积分不足', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '确认兑换',
      content: `兑换“${item.title}”需要 ${item.requiredScores} 积分`,
      success: async modalResult => {
        if (!modalResult.confirm || this.data.redeeming) return;
        const requestId = `wx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        this.setData({ redeeming: true });
        wx.showLoading({ title: '兑换中' });
        try {
          const response = await wx.cloud.callFunction({
            name: 'benefitService',
            data: { action: 'redeem', scoreItemId: item._id, requestId }
          });
          const result = response && response.result;
          const data = result && result.data;
          if (!result || !result.success || !data || typeof data.benefitCode !== 'string') {
            throw new Error((result && result.errMsg) || '兑换失败');
          }
          if (Number.isFinite(Number(data.remainingScores))) {
            this.setData({ userScores: Math.max(0, Math.trunc(Number(data.remainingScores))) });
          }
          wx.showModal({ title: '兑换成功', content: `权益码：${data.benefitCode}`, showCancel: false });
          this.load();
        } catch (error) {
          wx.showToast({ title: (error && error.message) || '兑换失败', icon: 'none' });
        } finally {
          wx.hideLoading();
          this.setData({ redeeming: false });
        }
      }
    });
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
