Page({
  data: { store: [], benefits: [], userScores: 0, loading: false, error: '' },
  onShow() { this.load(); },
  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const [storeRes, benefitsRes, userRes] = await Promise.all([
        wx.cloud.callFunction({ name: 'benefitService', data: { action: 'listStore' } }),
        wx.cloud.callFunction({ name: 'benefitService', data: { action: 'listBenefits' } }),
        wx.cloud.callFunction({ name: 'getUserInfo', data: {} })
      ]);
      if (!storeRes.result || !storeRes.result.success) throw new Error('商品加载失败');
      this.setData({ store: storeRes.result.data || [], benefits: benefitsRes.result && benefitsRes.result.success ? benefitsRes.result.data || [] : [], userScores: userRes.result && userRes.result.data ? userRes.result.data.scores || 0 : 0 });
    } catch (error) { console.error('[scores] load failed', error); this.setData({ error: '加载失败，请稍后重试' }); }
    finally { this.setData({ loading: false }); }
  },
  redeem(e) {
    const item = e.currentTarget.dataset.item;
    if (!item) return;
    if (this.data.userScores < item.requiredScores) { wx.showToast({ title: '积分不足', icon: 'none' }); return; }
    wx.showModal({ title: '确认兑换', content: `兑换「${item.title}」需要 ${item.requiredScores} 积分`, success: async res => {
      if (!res.confirm) return;
      const requestId = `wx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      wx.showLoading({ title: '兑换中' });
      try {
        const result = await wx.cloud.callFunction({ name: 'benefitService', data: { action: 'redeem', scoreItemId: item._id, requestId } });
        if (!result.result || !result.result.success) throw new Error(result.result && result.result.errMsg || '兑换失败');
        wx.showModal({ title: '兑换成功', content: `权益码：${result.result.data.benefitCode}`, showCancel: false });
        this.load();
      } catch (error) { wx.showToast({ title: error.message || '兑换失败', icon: 'none' }); }
      finally { wx.hideLoading(); }
    } });
  },
  retry() { this.load(); }
});
