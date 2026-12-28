const cart = require('../../services/cart');
// pages/index/index.js
const { STORAGE_KEYS } = require('../../constants/storage-keys');
Page({
  data: {
    cartCount: 0,
    heroImage: '/image/banners/cake_01.jpg',
    heroImageFailed: false,
    auxiliaryEntries: [
      { id: 'orders', icon: '订单', name: '订单中心', note: '查看历史订单' },
      { id: 'scores', icon: '积分', name: '积分商城', note: '兑换甜蜜好礼' },
      { id: 'service', icon: '咨询', name: '联系客服', note: '通过「我的」联系官方客服' }
    ]
  },
  onShow: function() { return this.loadCartCount(); },
  loadCartCount: function() {
    return cart.list().then(res => {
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
    if (mode) wx.setStorageSync(STORAGE_KEYS.ORDER_MODE, mode);
    wx.switchTab({ url: '/pages/goods/goods' });
  },
  goToCart: function() { wx.switchTab({ url: '/pages/cart/cart' }); },
  goToScores: function() { wx.switchTab({ url: '/pages/scores/scores' }); },
  goToMy: function() { wx.switchTab({ url: '/pages/my/my' }); },
  onAuxiliaryTap: function(e) {
    const id = e.currentTarget.dataset.id;
    if (id === 'orders') wx.navigateTo({ url: '/pages/orders/orders' });
    else if (id === 'scores') wx.switchTab({ url: '/pages/scores/scores' });
    else if (id === 'service') this.goToMy();
  }
});
