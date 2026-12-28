const catalog = require('../../services/catalog');
const cart = require('../../services/cart');
// pages/goods/goods.js

const { readOrderMode, writeOrderMode } = require('../../utils/order-mode');
const storeConfigService = require('../../services/store-config');
const {
  SPEC_KEYS, SPEC_SECTIONS,
  calculatePriceCents,
  defaultSpec,
  formatMoney,
  formatSpecLines,
  isSelectableSpec,
  normalizeSpecOptions,
  optionName
} = require('../../utils/goods-spec');

function responseResult(response) {
  return response && response.result && typeof response.result === 'object'
    ? response.result
    : null;
}

Page({
  data: {
    searchText: '',
    orderMode: 'pickup',
    storeName: '木渎花样城店',
    storeBusinessHours: '09:00–21:00',
    activeCategory: 'all',
    loading: false,
    loadingMore: false,
    hasMore: true,
    nextCursor: null,
    loadError: '',
    submittingAction: '',
    categories: [
      { id: 'all', name: '全部' },
      { id: 'birthday', name: '生日蛋糕' },
      { id: 'celebration', name: '祝寿蛋糕' },
      { id: 'couple', name: '情侣蛋糕' },
      { id: 'kids', name: '儿童蛋糕' },
      { id: 'giftbox', name: '礼盒套装' },
      { id: 'seasonal', name: '时令鲜果' }
    ],
    specSections: SPEC_SECTIONS,
    filteredGoods: [],
    showSpecPopup: false,
    currentItem: null,
    specOptions: {},
    selectedSpec: {},
    totalPrice: '0.00',
    totalPriceCents: 0,
    currentSpecCore: '',
    currentSpecExtra: ''
  },

  onLoad: function(options) {
    this.pageActive = true;
    this.storeRequestVersion = 0;
    this.requestVersion = 0;
    this.searchTimer = null;
    this.syncOrderMode();
    this.loadGoods();
  },

  onShow: function() {
    this.syncOrderMode();
    this.loadStoreHeader();
  },

  loadStoreHeader: function() {
    const version = ++this.storeRequestVersion;
    return storeConfigService.getPublic().then(config => {
      if (!this.pageActive || version !== this.storeRequestVersion) return;
      this.setData({
        storeName: config.name,
        storeBusinessHours: `${config.businessHours.open}–${config.businessHours.close}`
      });
    }).catch(() => {
      // Keep the compatibility copy when the optional public config is unavailable.
    });
  },

  syncOrderMode: function() {
    const orderMode = readOrderMode();
    if (orderMode !== this.data.orderMode) this.setData({ orderMode });
  },

  onModeTap: function(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode !== 'pickup' && mode !== 'delivery') return;
    if (!writeOrderMode(mode)) {
      wx.showToast({ title: '无法保存，请在结算页确认取货方式', icon: 'none' });
      return;
    }
    this.setData({ orderMode: mode });
  },

  onUnload: function() {
    this.pageActive = false;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.requestVersion += 1;
    this.storeRequestVersion += 1;
  },

  loadGoods: function(options = {}) {
    const append = options.append === true;
    if (append && (this.data.loading || this.data.loadingMore || this.data.loadError || !this.data.hasMore)) return;
    const version = append ? this.requestVersion : ++this.requestVersion;
    this.setData(append
      ? { loadingMore: true, loadError: '' }
      : { loading: true, loadingMore: false, loadError: '', filteredGoods: [], nextCursor: null, hasMore: true });
    return catalog.list({
      category: this.data.activeCategory === 'all' ? undefined : this.data.activeCategory,
      keyword: String(this.data.searchText || '').trim(),
      cursor: append ? this.data.nextCursor : undefined
    })
      .then(res => {
        if (version !== this.requestVersion) return;
        const result = res && res.result;
        const page = result && result.data;
        if (!result || !result.success || !page || !Array.isArray(page.items)) {
          throw new Error(result && result.errMsg ? result.errMsg : '商品加载失败');
        }
        const incoming = page.items.map(item => ({
          id: item.goodsId,
          goodsId: item.goodsId,
          name: item.name,
          desc: item.desc,
          price: item.priceText || formatMoney(item.priceCents),
          priceCents: item.priceCents,
          image: item.imageUrl,
          imageUrl: item.imageUrl,
          stampText: item.stampText,
          category: item.category,
          specConfig: item.specConfig
        }));
        const merged = append ? [...this.data.filteredGoods, ...incoming] : incoming;
        const seen = new Set();
        const filteredGoods = merged.filter(item => !seen.has(item.goodsId) && seen.add(item.goodsId));
        this.setData({ filteredGoods, loading: false, loadingMore: false, nextCursor: page.nextCursor, hasMore: page.hasMore === true && Boolean(page.nextCursor) });
      })
      .catch(error => {
        if (version !== this.requestVersion) return;
        console.error('[goods] [loadGoods] 失败:', error);
        this.setData({ loading: false, loadingMore: false, loadError: '商品加载失败，请点击重试' });
      });
  },

  onLoadMore: function() {
    this.loadGoods({ append: true });
  },

  onCartIconTap: function(e) {
    if (this.data.submittingAction) return;
    const goodsId = e.currentTarget.dataset.id;
    const item = this.data.filteredGoods.find(goods => goods.goodsId === goodsId);
    if (!item || !item.specConfig) {
      wx.showToast({ title: '商品规格暂不可用', icon: 'none' });
      return;
    }
    const specOptions = normalizeSpecOptions(item.specConfig);
    const selectedSpec = defaultSpec(specOptions);
    if (SPEC_KEYS.some(key => !selectedSpec[key])) {
      wx.showToast({ title: '商品规格配置不完整', icon: 'none' });
      return;
    }
    const lines = formatSpecLines(selectedSpec);
    this.setData({
      showSpecPopup: true,
      currentItem: item,
      specOptions,
      selectedSpec,
      totalPrice: formatMoney(item.priceCents),
      totalPriceCents: item.priceCents,
      currentSpecCore: lines.core,
      currentSpecExtra: lines.extra
    });
    this.calcTotalPrice();
  },

  onSpecOptionTap: function(e) {
    if (this.data.submittingAction) return;
    const { spec, name } = e.currentTarget.dataset;
    if (!SPEC_KEYS.includes(spec) || typeof name !== 'string') return;
    const options = this.data.specOptions[spec];
    if (!Array.isArray(options) || !options.some(option => optionName(option) === name)) return;
    const selectedSpec = { ...this.data.selectedSpec, [spec]: name };
    const lines = formatSpecLines(selectedSpec);
    this.setData({
      selectedSpec,
      currentSpecCore: lines.core,
      currentSpecExtra: lines.extra
    });
    this.calcTotalPrice();
  },

  calcTotalPrice: function() {
    const item = this.data.currentItem;
    if (!item) return;
    const { selectedSpec, specOptions } = this.data;
    const totalCents = calculatePriceCents(item.priceCents, selectedSpec, specOptions);
    if (!Number.isSafeInteger(totalCents) || totalCents < 0) {
      this.setData({ totalPriceCents: null, totalPrice: '--' });
      return;
    }
    this.setData({ totalPriceCents: totalCents, totalPrice: formatMoney(totalCents) });
  },

  onGoodsTap: function(e) {
    const goodsId = e.currentTarget.dataset.id;
    if (typeof goodsId !== 'string' || !goodsId) return;
    wx.navigateTo({ url: `/pages/goods-detail/goods-detail?id=${encodeURIComponent(goodsId)}` });
  },

  onCloseSpecPopup: function() {
    if (!this.data.submittingAction) this.setData({ showSpecPopup: false });
  },

  onConfirmAddToCart: function() {
    return this.submitSelectedSpec('cart');
  },

  onBuyNow: function() {
    return this.submitSelectedSpec('buy');
  },

  submitSelectedSpec: function(action) {
    const { currentItem, selectedSpec, specOptions, submittingAction } = this.data;
    if (action !== 'cart' && action !== 'buy') return Promise.resolve(false);
    if (submittingAction || !this.data.showSpecPopup || this.pageActive === false) return Promise.resolve(false);
    if (!currentItem || !isSelectableSpec(selectedSpec, specOptions)) {
      wx.showToast({ title: '请先完成规格选择', icon: 'none' });
      return Promise.resolve(false);
    }

    if (!Number.isSafeInteger(calculatePriceCents(currentItem.priceCents, selectedSpec, specOptions))) {
      wx.showToast({ title: '商品价格异常，请刷新', icon: 'none' });
      return Promise.resolve(false);
    }
    this.setData({ submittingAction: action });
    return cart.sync({ items: [{ goodsId: currentItem.goodsId, spec: selectedSpec, quantity: 1 }] }).then(result => {
      if (this.pageActive === false) return false;
      if (action === 'buy') {
        return cart.resolveCartItemId(result, currentItem.goodsId, selectedSpec).then(cartItemId => {
          if (this.pageActive === false) return false;
          this.setData({ showSpecPopup: false, submittingAction: '' });
          wx.navigateTo({
            url: `/pages/checkout/checkout?ids=${encodeURIComponent(cartItemId)}`,
            fail: () => wx.showToast({ title: '进入结算失败，请从购物车继续', icon: 'none' })
          });
          return true;
        });
      }

      wx.showToast({ title: '已加入购物车', icon: 'success' });
      this.setData({ showSpecPopup: false, submittingAction: '' });
      return true;
    }).catch(error => {
      if (this.pageActive === false) return false;
      if (error.code === 'CART_ITEM_UNRESOLVED') this.setData({ showSpecPopup: false });
      console.error(`[goods] [submitSelectedSpec:${action}] 失败:`, error);
      wx.showToast({ title: error.message || '提交失败', icon: 'none' });
      this.setData({ submittingAction: '' });
      return false;
    });
  },

  onCategoryTap: function(e) {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.setData({ activeCategory: e.currentTarget.dataset.id });
    this.loadGoods();
  },

  onSearchInput: function(e) {
    // 在防抖期就让旧查询失效，避免之前的结果短暂覆盖新关键词。
    this.requestVersion += 1;
    this.setData({ searchText: e.detail.value, loading: true, loadingMore: false, loadError: '' });
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.loadGoods();
    }, 300);
  },

  onSubmitSearch() {
    if (!this.searchTimer) return;
    clearTimeout(this.searchTimer);
    this.searchTimer = null;
    return this.loadGoods();
  },

  onClearSearch() {
    clearTimeout(this.searchTimer);
    this.searchTimer = null;
    this.setData({ searchText: '' });
    return this.loadGoods();
  },

  onResetFilters() {
    this.setData({ activeCategory: 'all' });
    return this.onClearSearch();
  }
});
