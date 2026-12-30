'use strict';
const { published, navigate, posterCover, storyImage } = require('../../utils/decoration');
const storeConfig = require('../../services/store-config');
const { writeOrderMode } = require('../../utils/order-mode');
const { refreshCartCount } = require('../goods/cart-count');
const { initialShopContact, shopContactMethods } = require('../../utils/shop-contact');

// 微信胶囊的上下间距随机型变化。独立计算，避免固定高度压住状态栏。
function navigationLayout() {
  let statusBar = 20;
  let navHeight = 44;
  try {
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    if (Number.isFinite(info.statusBarHeight)) statusBar = info.statusBarHeight;
    const menu = wx.getMenuButtonBoundingClientRect();
    if (menu.top >= statusBar && menu.height > 0) {
      navHeight = Math.max(40, (menu.top - statusBar) * 2 + menu.height);
    }
  } catch (_) { /* 无胶囊的预览环境使用默认尺寸 */ }
  return { statusBar, navHeight };
}

Page({
  data: {
    statusBar: 20, navHeight: 44,
    ...initialShopContact,
    cartCount: 0,
    store: null,
    storePhone: '',
    posters: [], sections: [], stories: {}, logo: '', announcement: '', theme: '#761f26',
    currentImage: 0, cover: '',
    heroImageFailed: false
  },
  onResize() { this.setData(navigationLayout()); },
  onShow() {
    this._visible = true;
    const { logo, announcement, theme, posters, sections, slots } = published(wx);
    const previous = this.data.posters[this.data.currentImage];
    const currentImage = previous ? Math.max(0, posters.findIndex(item => item.id === previous.id)) : 0;
    this.setData({
      ...navigationLayout(), logo, announcement, theme, posters,
      currentImage, cover: posterCover(posters[currentImage]), heroImageFailed: false,
      sections: sections.filter(section => section.visible), stories: { ...slots.stories, src: storyImage(slots.stories) }
    });
    if (wx.setNavigationBarColor) wx.setNavigationBarColor({ frontColor: '#ffffff', backgroundColor: theme });
    this.planNextPoster();
    return Promise.all([refreshCartCount(this), this.loadStore()]);
  },
  planNextPoster() {
    clearTimeout(this._timer);
    if (!this._visible || this.data.heroImageFailed || this.data.posters.length < 2) return;
    this._timer = setTimeout(() => {
      this.selectPoster((this.data.currentImage + 1) % this.data.posters.length);
    }, 6500);
  },
  selectPoster(currentImage) {
    if (!this._visible || !Number.isInteger(currentImage)) return;
    const poster = this.data.posters[currentImage];
    if (!poster) return;
    this.setData({ currentImage, cover: posterCover(poster) });
    this.planNextPoster();
  },
  onPosterChange(e) { this.selectPoster(e.detail.current); },
  onIndicator(e) {
    this.selectPoster(Number(e.currentTarget.dataset.index));
  },
  onPosterTap(event) {
    if (!this._visible) return;
    if (event.currentTarget.dataset.link !== 'none') return this.onDecorationTap(event);
    const count = this.data.posters.length;
    if (count > 1) this.selectPoster((this.data.currentImage + 1) % count);
  },
  onHide() {
    this._cartRequest = null;
    this._storeRequest = null;
    this._visible = false;
    this.closeShopContact();
    clearTimeout(this._timer);
  },
  onUnload() { this.onHide(); },
  async loadStore() {
    const request = this._storeRequest = {};
    try {
      const { name, address, phone, businessHours } = await storeConfig.getPublic();
      if (this._storeRequest !== request) return;
      const hours = businessHours && businessHours.open && businessHours.close
        ? businessHours.open + '–' + businessHours.close : '';
      this.setData({ store: name ? { name, address: address || '', hours } : null, storePhone: phone || '' });
    } catch (_) {
      if (this._storeRequest === request) this.setData({ store: null, storePhone: '' });
    }
  },
  onHeroImageError(event) {
    if (!this._visible) return;
    const { id } = event.currentTarget.dataset;
    const { posters, currentImage } = this.data;
    const index = posters.findIndex(item => item.id === id);
    if (index < 0) return;
    // 只从本次展示剔除坏图。保留当前海报，重新进入首页时重试发布版。
    const remaining = posters.filter((_, i) => i !== index);
    const next = index < currentImage ? currentImage - 1 : currentImage;
    const selected = next < remaining.length ? next : 0;
    this.setData({
      posters: remaining, currentImage: selected,
      cover: posterCover(remaining[selected]), heroImageFailed: !remaining.length
    });
    this.planNextPoster();
  },
  onStores() { wx.navigateTo({ url: '/pages/stores/stores' }); },
  onGift() { wx.navigateTo({ url: '/pages/gifts/gifts?view=redeem' }); },
  onWelcome() { wx.navigateTo({ url: '/pages/gifts/gifts?view=welcome' }); },
  onDecorationTap(event) {
    if (this._visible) navigate(wx, event.currentTarget.dataset.link);
  },
  onService() { wx.navigateTo({ url: '/pages/stories/stories?view=service' }); },
  onOpenCollection() {
    if (this._visible) wx.navigateTo({ url: '/pages/collection/collection' });
  },
  goToCart() { wx.switchTab({ url: '/pages/cart/cart' }); },
  goToGoods: function(e) {
    const mode = e && e.currentTarget && e.currentTarget.dataset.mode;
    if (mode && !writeOrderMode(mode)) {
      wx.showToast({ title: '取货方式未保存，请在点单页确认', icon: 'none' });
    }
    wx.switchTab({ url: '/pages/goods/goods' });
  },
  goToScores: function() { wx.navigateTo({ url: '/pages/scores/scores' }); },
  onNotice() { wx.navigateTo({ url: '/pages/order-notice/order-notice' }); },
  ...shopContactMethods
});
