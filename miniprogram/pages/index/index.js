'use strict';
const { refreshCartCount } = require('../goods/cart-count');
const storeConfig = require('../../services/store-config');
const { writeOrderMode } = require('../../utils/order-mode');
Page({
  data: {
    cartCount: 0,
    store: null,
    posters: [
      { id: 'cherry', title: '把相聚装进蛋糕', src: '/image/brand/poster-1.jpg' },
      { id: 'heart', title: '爱意，层层叠叠', src: '/image/brand/poster-2.jpg' },
      { id: 'berry', title: '草莓正当甜', src: '/image/brand/poster-3.jpg' }
    ],
    currentImage: 0,
    heroImageFailed: false
  },
  onShow() {
    this._visible = true;
    this.planNextPoster();
    return Promise.all([refreshCartCount(this), this.loadStore()]);
  },
  planNextPoster() {
    clearTimeout(this._timer);
    if (!this._visible || this.data.heroImageFailed) return;
    this._timer = setTimeout(() => {
      if (!this._visible) return;
      this.setData({ currentImage: (this.data.currentImage + 1) % this.data.posters.length });
      this.planNextPoster();
    }, 6500);
  },
  onPosterChange(e) {
    if (!this._visible) return;
    const current = e.detail.current;
    if (Number.isInteger(current) && current >= 0 && current < this.data.posters.length) {
      this.setData({ currentImage: current });
      this.planNextPoster();
    }
  },
  onIndicator(e) {
    this.onPosterChange({ detail: { current: Number(e.currentTarget.dataset.index) } });
  },
  onHide() {
    this._cartRequest = null;
    this._storeRequest = null;
    this._visible = false;
    clearTimeout(this._timer);
  },
  onUnload() { this.onHide(); },
  async loadStore() {
    const request = this._storeRequest = {};
    try {
      const { name, address, businessHours } = await storeConfig.getPublic();
      if (this._storeRequest !== request) return;
      const hours = businessHours && businessHours.open && businessHours.close
        ? businessHours.open + '–' + businessHours.close : '';
      this.setData({ store: name ? { name, address: address || '', hours } : null });
    } catch (_) {
      if (this._storeRequest === request) this.setData({ store: null });
    }
  },
  onHeroImageError() {
    clearTimeout(this._timer);
    this.setData({ heroImageFailed: true });
  },
  onStores() { wx.navigateTo({ url: '/pages/stores/stores' }); },
  onGift() { wx.navigateTo({ url: '/pages/gifts/gifts?view=redeem' }); },
  onWelcome() { wx.navigateTo({ url: '/pages/gifts/gifts?view=welcome' }); },
  onStories() { wx.navigateTo({ url: '/pages/stories/stories' }); },
  onService() { wx.navigateTo({ url: '/pages/stories/stories?view=service' }); },
  onOpenCollection() {
    if (this._visible) wx.navigateTo({ url: '/pages/collection/collection' });
  },
  goToGoods: function(e) {
    const mode = e && e.currentTarget && e.currentTarget.dataset.mode;
    if (mode && !writeOrderMode(mode)) {
      wx.showToast({ title: '取货方式未保存，请在点单页确认', icon: 'none' });
    }
    wx.switchTab({ url: '/pages/goods/goods' });
  },
  goToCart: function() { wx.switchTab({ url: '/pages/cart/cart' }); },
  goToScores: function() { wx.navigateTo({ url: '/pages/scores/scores' }); },
  onNotice() { wx.navigateTo({ url: '/pages/order-notice/order-notice' }); }
});
