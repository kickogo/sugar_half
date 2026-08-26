'use strict';

const ERROR_TEXT = '加载失败，请稍后重试';

Page({
  data: { store: [], benefits: [], userScores: 0, loading: false, loadingMore: false, hasMore: true, nextCursor: null, benefitsLoadingMore: false, benefitsHasMore: true, benefitsCursor: null, error: '', redeeming: false },
  onShow() { this.load(); },
  onReachBottom() { this.data.hasMore ? this.load(false) : this.loadBenefits(false); },
  async load(reset = true) {
    if (this.data.loading || this.data.loadingMore || (!reset && !this.data.hasMore)) return;
    this.setData(reset ? { loading: true, loadingMore: false, error: '', store: [], nextCursor: null, hasMore: true } : { loadingMore: true, error: '' });
    try {
      const [storeRes, userRes] = await Promise.all([
        wx.cloud.callFunction({ name: 'benefitService', data: { action: 'listStore', cursor: reset ? undefined : this.data.nextCursor, pageSize: 20 } }),
        reset ? wx.cloud.callFunction({ name: 'getUserInfo', data: {} }) : Promise.resolve(null)
      ]);
      const result = storeRes && storeRes.result;
      if (!result || !result.success) throw Object.assign(new Error(ERROR_TEXT), { code: result && result.code });
      const payload = result.data || {};
      const incoming = Array.isArray(payload.items) ? payload.items : (Array.isArray(payload) ? payload : []);
      const merged = reset ? incoming : this.data.store.concat(incoming);
      const ids = new Set();
      const store = merged.filter(item => item && item._id && !ids.has(item._id) && ids.add(item._id));
      const scoreData = userRes && userRes.result && userRes.result.data;
      this.setData({ store, loading: false, loadingMore: false, nextCursor: payload.nextCursor || null, hasMore: payload.hasMore !== false, ...(scoreData ? { userScores: Number(scoreData.scores) || 0 } : {}) });
      if (reset) {
        const benefitsRes = await wx.cloud.callFunction({ name: 'benefitService', data: { action: 'listBenefits' } });
        const benefitsData = benefitsRes.result && benefitsRes.result.success ? benefitsRes.result.data || {} : {};
        this.setData({
          benefits: Array.isArray(benefitsData.items) ? benefitsData.items : (Array.isArray(benefitsData) ? benefitsData : []),
          benefitsCursor: benefitsData.nextCursor || null,
          benefitsHasMore: benefitsData.hasMore === true
        });
      }
    } catch (error) {
      console.error('[scores] load failed', { code: error && error.code });
      this.setData({ loading: false, loadingMore: false, error: ERROR_TEXT });
    }
  },
  async loadBenefits(reset = true) {
    if (this.data.benefitsLoadingMore || (!reset && !this.data.benefitsHasMore)) return;
    this.setData({ benefitsLoadingMore: true, error: '' });
    try {
      const response = await wx.cloud.callFunction({ name: 'benefitService', data: { action: 'listBenefits', cursor: reset ? undefined : this.data.benefitsCursor, pageSize: 20 } });
      const result = response && response.result;
      if (!result || !result.success) throw Object.assign(new Error(ERROR_TEXT), { code: result && result.code });
      const payload = result.data || {};
      const incoming = Array.isArray(payload.items) ? payload.items : (Array.isArray(payload) ? payload : []);
      const merged = reset ? incoming : this.data.benefits.concat(incoming);
      const ids = new Set();
      const benefits = merged.filter(item => item && item.benefitCode && !ids.has(item.benefitCode) && ids.add(item.benefitCode));
      this.setData({ benefits, benefitsCursor: payload.nextCursor || null, benefitsHasMore: payload.hasMore === true, benefitsLoadingMore: false });
    } catch (error) {
      console.error('[scores] benefits load failed', { code: error && error.code });
      this.setData({ benefitsLoadingMore: false, error: ERROR_TEXT });
    }
  },
  redeem(e) {
    const item = e.currentTarget.dataset.item;
    if (!item || this.data.redeeming) return;
    if (this.data.userScores < item.requiredScores) { wx.showToast({ title: '积分不足', icon: 'none' }); return; }
    wx.showModal({ title: '确认兑换', content: `兑换「${item.title}」需要 ${item.requiredScores} 积分`, success: async res => {
      if (!res.confirm || this.data.redeeming) return;
      const requestId = `wx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      this.setData({ redeeming: true });
      wx.showLoading({ title: '兑换中' });
      try {
        const response = await wx.cloud.callFunction({ name: 'benefitService', data: { action: 'redeem', scoreItemId: item._id, requestId } });
        const result = response && response.result;
        if (!result || !result.success) throw new Error(result && result.errMsg || '兑换失败');
        wx.showModal({ title: '兑换成功', content: `权益码：${result.data.benefitCode}`, showCancel: false });
        this.load();
      } catch (error) { wx.showToast({ title: error.message || '兑换失败', icon: 'none' }); }
      finally { wx.hideLoading(); this.setData({ redeeming: false }); }
    } });
  },
  retry() { this.load(); }
});
