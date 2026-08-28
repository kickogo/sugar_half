// pages/index/index.js
Page({
  data: {
    cartCount: 0,
    heroImage: '/image/banners/cake_01.png',
    heroImageFailed: false,
    auxiliaryEntries: [
      { id: 'member', icon: '会员', name: '会员福利', note: '积分与专属权益' },
      { id: 'scores', icon: '积分', name: '积分商城', note: '兑换甜蜜好礼' },
      { id: 'service', icon: '咨询', name: '在线咨询', note: '营业时间 09:00-21:00' }
    ]
  },
  onShow: function() { return this.loadCartCount(); },
  loadCartCount: function() {
    return wx.cloud.callFunction({ name: 'getCartList', data: {} }).then(res => {
      const result = res && res.result;
      if (!result || !result.success || !Array.isArray(result.data)) {
        throw new Error(result && result.errMsg ? result.errMsg : '购物车数量加载失败');
      }
      const cartCount = result.data.reduce((sum, item) => (
        sum + (Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 0)
      ), 0);
      this.setData({ cartCount });
      return cartCount;
    }).catch(error => {
      console.error('[index] [loadCartCount] 失败:', error);
      return this.data.cartCount;
    });
  },
  onHeroImageError: function() { this.setData({ heroImageFailed: true }); },
  goToGoods: function(e) {
    const mode = e && e.currentTarget && e.currentTarget.dataset.mode;
    if (mode) wx.setStorageSync('orderMode', mode);
    wx.switchTab({ url: '/pages/goods/goods' });
  },
  goToCart: function() { wx.switchTab({ url: '/pages/cart/cart' }); },
  goToMy: function() { wx.switchTab({ url: '/pages/my/my' }); },
  onAuxiliaryTap: function(e) {
    const id = e.currentTarget.dataset.id;
    if (id === 'member') this.goToMy();
    else if (id === 'scores') wx.switchTab({ url: '/pages/scores/scores' });
    else if (id === 'service') wx.showToast({ title: '客服将在营业时间内回复', icon: 'none' });
  }
});
