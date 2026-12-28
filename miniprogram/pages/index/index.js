const cart = require('../../services/cart');
const { writeOrderMode } = require('../../utils/order-mode');
Page({
  data: {
    cartCount: 0,
    heroImage: '/image/banners/cake_01.jpg',
    heroImageFailed: false,
    auxiliaryEntries: [
      { id: 'orders', name: '我的订单' },
      { id: 'notice', name: '下单须知' }
    ]
  },
  onShow() { return this.loadCartCount(); },
  onHide() { this._cartRequest = null; },
  onUnload() { this.onHide(); },
  loadCartCount: function() {
    const request = this._cartRequest = {};
    return cart.list().then(res => {
      const result = res && res.result;
      if (!result || !result.success || !Array.isArray(result.data)) {
        throw new Error(result && result.errMsg ? result.errMsg : '购物车数量加载失败');
      }
      const cartCount = result.data.reduce((sum, item) => (
        sum + (Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 0)
      ), 0);
      if (request === this._cartRequest) this.setData({ cartCount });
      return cartCount;
    }).catch(error => {
      if (request === this._cartRequest) this.setData({ cartCount: 0 });
      console.error('[index] [loadCartCount] 失败:', error);
      return this.data.cartCount;
    });
  },
  onHeroImageError: function() { this.setData({ heroImageFailed: true }); },
  goToGoods: function(e) {
    const mode = e && e.currentTarget && e.currentTarget.dataset.mode;
    if (mode && !writeOrderMode(mode)) {
      wx.showToast({ title: '取货方式未保存，请在点单页确认', icon: 'none' });
    }
    wx.switchTab({ url: '/pages/goods/goods' });
  },
  goToCart: function() { wx.switchTab({ url: '/pages/cart/cart' }); },
  goToScores: function() { wx.switchTab({ url: '/pages/scores/scores' }); },
  onAuxiliaryTap: function(e) {
    const id = e.currentTarget.dataset.id;
    if (id === 'orders') wx.navigateTo({ url: '/pages/orders/orders' });
    else if (id === 'notice') wx.navigateTo({ url: '/pages/order-notice/order-notice' });
  }
});
