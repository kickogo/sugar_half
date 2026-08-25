// pages/goods/goods.js

const SPEC_KEYS = ['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'];
const PREFERRED_DEFAULTS = {
  card: '不需要',
  candle: '数字蜡烛',
  mention: '不需要',
  packaging: '礼盒',
  cream: '无需增量'
};

function optionName(option) {
  return typeof option === 'string' ? option : option && option.name;
}

function formatMoney(cents) {
  return (cents / 100).toFixed(2);
}

function defaultSpec(specConfig) {
  return SPEC_KEYS.reduce((result, key) => {
    const options = specConfig && specConfig[key];
    const preferred = PREFERRED_DEFAULTS[key];
    const preferredOption = Array.isArray(options)
      ? options.find(option => optionName(option) === preferred)
      : null;
    result[key] = optionName(preferredOption || (Array.isArray(options) ? options[0] : null)) || '';
    return result;
  }, {});
}

function formatSpecLines(spec) {
  return {
    core: [spec.size, spec.filling].filter(Boolean).join(' · '),
    extra: [spec.card, spec.candle, spec.mention, spec.packaging, spec.cream]
      .filter(Boolean)
      .join(' · ')
  };
}

Page({
  data: {
    searchText: '',
    activeCategory: 'all',
    loading: false,
    loadingMore: false,
    hasMore: true,
    nextCursor: null,
    loadError: '',
    addingToCart: false,
    categories: [
      { id: 'all', name: '全部商品' },
      { id: 'birthday', name: '生日蛋糕' },
      { id: 'celebration', name: '祝寿蛋糕' },
      { id: 'couple', name: '情侣蛋糕' },
      { id: 'kids', name: '儿童蛋糕' },
      { id: 'giftbox', name: '礼盒套装' },
      { id: 'seasonal', name: '时令鲜果' }
    ],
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

  onLoad: function() {
    this.requestVersion = 0;
    this.searchTimer = null;
    this.loadGoods();
  },

  onUnload: function() {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.requestVersion += 1;
  },

  loadGoods: function(options = {}) {
    const append = options.append === true;
    if (append && (this.data.loading || this.data.loadingMore || !this.data.hasMore)) return;
    const version = append ? this.requestVersion : ++this.requestVersion;
    this.setData(append
      ? { loadingMore: true, loadError: '' }
      : { loading: true, loadingMore: false, loadError: '', filteredGoods: [], nextCursor: null, hasMore: true });
    return wx.cloud.callFunction({
      name: 'getGoodsList',
      data: {
        category: this.data.activeCategory === 'all' ? undefined : this.data.activeCategory,
        keyword: String(this.data.searchText || '').trim(),
        cursor: append ? this.data.nextCursor : undefined,
        pageSize: 20
      }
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
        this.setData({ filteredGoods, loading: false, loadingMore: false, nextCursor: page.nextCursor, hasMore: page.hasMore === true });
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
    const goodsId = e.currentTarget.dataset.id;
    const item = this.data.filteredGoods.find(goods => goods.goodsId === goodsId);
    if (!item || !item.specConfig) {
      wx.showToast({ title: '商品规格暂不可用', icon: 'none' });
      return;
    }
    const selectedSpec = defaultSpec(item.specConfig);
    if (SPEC_KEYS.some(key => !selectedSpec[key])) {
      wx.showToast({ title: '商品规格配置不完整', icon: 'none' });
      return;
    }
    const lines = formatSpecLines(selectedSpec);
    this.setData({
      showSpecPopup: true,
      currentItem: item,
      specOptions: item.specConfig,
      selectedSpec,
      totalPrice: formatMoney(item.priceCents),
      totalPriceCents: item.priceCents,
      currentSpecCore: lines.core,
      currentSpecExtra: lines.extra
    });
    this.calcTotalPrice();
  },

  onSpecOptionTap: function(e) {
    const { spec, name } = e.currentTarget.dataset;
    if (!SPEC_KEYS.includes(spec) || typeof name !== 'string') return;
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
    let totalCents = item.priceCents;
    for (const key of ['size', 'packaging', 'cream']) {
      const options = specOptions[key] || [];
      const selected = options.find(option => optionName(option) === selectedSpec[key]);
      if (selected && typeof selected === 'object') {
        const delta = Number.isSafeInteger(selected.priceDeltaCents)
          ? selected.priceDeltaCents
          : Math.round((selected.price || 0) * 100);
        totalCents += delta;
      }
    }
    this.setData({ totalPriceCents: totalCents, totalPrice: formatMoney(totalCents) });
  },

  onCloseSpecPopup: function() {
    if (!this.data.addingToCart) this.setData({ showSpecPopup: false });
  },

  onConfirmAddToCart: function() {
    const { currentItem, selectedSpec, addingToCart } = this.data;
    if (!currentItem || addingToCart) return;
    this.setData({ addingToCart: true });
    wx.cloud.callFunction({
      name: 'syncCart',
      data: {
        items: [{
          goodsId: currentItem.goodsId,
          spec: selectedSpec,
          quantity: 1
        }]
      }
    }).then(res => {
      const result = res && res.result;
      if (!result || !result.success) {
        throw new Error(result && result.errMsg ? result.errMsg : '添加失败');
      }
      wx.showToast({ title: '已加入购物车', icon: 'success' });
      this.setData({ showSpecPopup: false, addingToCart: false });
    }).catch(error => {
      console.error('[goods] [onConfirmAddToCart] 失败:', error);
      wx.showToast({ title: error.message || '添加失败', icon: 'none' });
      this.setData({ addingToCart: false });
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
    this.setData({ searchText: e.detail.value });
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadGoods(), 300);
  }
});
