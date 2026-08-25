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
    allGoods: [],
    filteredGoods: [],
    showSpecPopup: false,
    currentItem: null,
    specOptions: {},
    selectedSpec: {},
    totalPrice: 0,
    currentSpecCore: '',
    currentSpecExtra: ''
  },

  onLoad: function() {
    this.loadGoods();
  },

  loadGoods: function() {
    if (this.data.loading) return;
    this.setData({ loading: true, loadError: '' });
    wx.cloud.callFunction({ name: 'getGoodsList' })
      .then(res => {
        const result = res && res.result;
        if (!result || !result.success || !Array.isArray(result.data)) {
          throw new Error(result && result.errMsg ? result.errMsg : '商品加载失败');
        }
        const allGoods = result.data.map(item => ({
          id: item.goodsId,
          goodsId: item.goodsId,
          name: item.name,
          desc: item.desc,
          price: item.price,
          priceCents: item.priceCents,
          image: item.imageUrl,
          imageUrl: item.imageUrl,
          stampText: item.stampText,
          category: item.category,
          specConfig: item.specConfig
        }));
        this.setData({ allGoods, loading: false });
        this.filterGoods();
      })
      .catch(error => {
        console.error('[goods] [loadGoods] 失败:', error);
        this.setData({ loading: false, loadError: '商品加载失败，请点击重试', allGoods: [], filteredGoods: [] });
      });
  },

  onCartIconTap: function(e) {
    const goodsId = e.currentTarget.dataset.id;
    const item = this.data.allGoods.find(goods => goods.goodsId === goodsId);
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
      totalPrice: item.price,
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
    let total = item.price;
    for (const key of ['size', 'packaging', 'cream']) {
      const options = specOptions[key] || [];
      const selected = options.find(option => optionName(option) === selectedSpec[key]);
      if (selected && typeof selected === 'object' && Number.isFinite(selected.price)) {
        total += selected.price;
      }
    }
    this.setData({ totalPrice: Math.round(total * 100) / 100 });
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
    this.setData({ activeCategory: e.currentTarget.dataset.id });
    this.filterGoods();
  },

  onSearchInput: function(e) {
    this.setData({ searchText: e.detail.value });
    this.filterGoods();
  },

  filterGoods: function() {
    const { allGoods, activeCategory, searchText } = this.data;
    const query = String(searchText || '').trim().toLowerCase();
    const filteredGoods = allGoods.filter(item => {
      const matchesCategory = activeCategory === 'all' || item.category === activeCategory;
      const matchesQuery = !query || `${item.name} ${item.desc}`.toLowerCase().includes(query);
      return matchesCategory && matchesQuery;
    });
    this.setData({ filteredGoods });
  }
});
