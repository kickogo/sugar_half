'use strict';
const CATEGORIES = require('../../constants/catalog-categories');
const { published, navigate } = require('../../utils/decoration');
const { refreshCartCount } = require('./cart-count');
const { consumeAll } = require('./catalog-intent');
const catalog = require('../../services/catalog');
const cart = require('../../services/cart');
const { trackCartWrite } = require('../../utils/cart-activity');

const { readOrderMode, writeOrderMode } = require('../../utils/order-mode');
const { loadMenuSchedule } = require('./menu-schedule');
const { menuCard } = require('./menu-card');
const {
  specKeysFor, specSectionsFor, SPEC_SECTIONS,
  calculatePriceCents,
  defaultSpec,
  formatMoney,
  formatSpecLines,
  isSelectableSpec,
  normalizeSpecOptions,
  optionName
} = require('../../utils/goods-spec');

// 保持已展示的顺序。只给当前游标页新增的商品分组，跨页相邻同类沿用前一标题。
function appendGroups(previous, incoming, categories) {
  const ordered = previous.slice();
  const seen = new Set(previous.map(row => row.goodsId));
  const groups = new Map();
  for (const category of categories) {
    if (category.id !== 'all') groups.set(category.id, { ...category, rows:[] });
  }
  const other = { id:'other', name:'其他商品', subtitle:'', rows:[] };
  groups.set(other.id, other);
  for (const row of incoming) {
    if (seen.has(row.goodsId)) continue;
    seen.add(row.goodsId);
    const group = groups.get(row.category) || other;
    group.rows.push(row);
  }
  for (const group of groups.values()) {
    for (const row of group.rows) {
      const tail = ordered[ordered.length - 1];
      const startsGroup = !tail || tail.category !== group.id;
      ordered.push({
        ...row, category:group.id, startsGroup, groupName:group.name, subtitle:group.subtitle,
        sectionId:startsGroup ? 'section-' + group.id + '-' + ordered.length : ''
      });
    }
  }
  return ordered;
}

Page({
  data: {
    searchText: '',
    collection: {}, rewards: {}, banners: {},
    orderMode: 'pickup',
    cartCount: 0,
    queryCategory: 'all', targetSection: '', targetTab: '',
    storeName: '查看门店',
    storeBusinessHours: '', minAdvanceHours: 0, pickupHint: '',
    activeCategory: 'all',
    loading: false,
    loadingMore: false,
    hasMore: true,
    nextCursor: null,
    loadError: '',
    submittingAction: '',
    categories: [
      { id: 'all', name: '全部', subtitle: 'Les Gâteaux' },
      ...CATEGORIES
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
    // 新建点单页默认已是全部商品，消费意图后只执行一次首屏请求。
    consumeAll();
    this.syncOrderMode();
    this.loadGoods();
  },

  onShow: function() {
    this.pageActive = true;
    const { slots, banners } = published(wx);
    this.setData({ collection: slots.collection, rewards: slots.rewards, banners });
    if (!this._writing && this.data.submittingAction) this.setData({ submittingAction:'' });
    this.syncOrderMode();
    if (consumeAll()) {
      this._reload = false;
      this.onResetFilters();
    } else if (this._reload) {
      this._reload = false;
      this.loadGoods();
    }
    return Promise.all([this.loadStoreHeader(), refreshCartCount(this)]);
  },
  onHide() {
    this.pageActive = false;
    this._write = null;
    clearTimeout(this.searchTimer);
    this.searchTimer = null;
    this._reload = this.data.loading || this.data.loadingMore;
    this.requestVersion++;
    this._measuring = false;
    this._cartRequest = null;
    this.setData({ showSpecPopup:false });
    this.storeRequestVersion += 1;
  },

  onDecorationTap(event) {
    if (this.pageActive) navigate(wx, event.currentTarget.dataset.link);
  },
  onStoreInfo() { wx.navigateTo({ url: '/pages/stores/stores' }); },
  async onQuickAdd(e) {
    if (!this.pageActive || this.data.submittingAction || this._writing) return;
    const item = this.data.filteredGoods.find(row => row.goodsId === e.currentTarget.dataset.id);
    if (!item || !item.specConfig) return;
    if (!item.quickAdd) return this.onCartIconTap(e);
    const options = normalizeSpecOptions(item.specConfig);
    const spec = defaultSpec(options);
    if (!isSelectableSpec(spec,options) || !Number.isSafeInteger(calculatePriceCents(item.priceCents,spec,options))) {
      wx.showToast({title:'请选择规格后再加入购物车',icon:'none'});
      return;
    }
    this._writing = true;
    const write = this._write = {};
    this.setData({submittingAction:'quick'});
    try {
      await trackCartWrite(cart.sync({items:[{goodsId:item.goodsId,quantity:1,spec}]}));
      if (!this.pageActive || this._write !== write) return;
      refreshCartCount(this);
      wx.showToast({title:'已按默认规格加购',icon:'none'});
    } catch (_) {
      if (this.pageActive && this._write === write) wx.showToast({title:'请先查看购物车确认结果',icon:'none'});
    } finally {
      this.finishWrite(write);
    }
  },

  finishWrite(write) {
    this._writing = false;
    if (this.pageActive === false) return;
    if (this._write !== write) {
      // 切走期间请求可能已成功。返回时只核对数量，不重复写入或自动进入结算。
      refreshCartCount(this);
      this.setData({ submittingAction:'' });
    } else if (this.data.submittingAction) {
      this.setData({ submittingAction:'' });
    }
  },

  async loadStoreHeader() {
    const version = ++this.storeRequestVersion;
    if (this.data.pickupHint) this.setData({ pickupHint:'' });
    const header = await loadMenuSchedule();
    if (this.pageActive && version === this.storeRequestVersion) this.setData(header);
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
    this._write = null;
    this._cartRequest = null;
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
      : { loading: true, loadingMore: false, loadError: '', filteredGoods: [], nextCursor: null, hasMore: true, targetSection:'' });
    return catalog.list({
      category: this.data.queryCategory === 'all' ? undefined : this.data.queryCategory,
      keyword: String(this.data.searchText || '').trim(),
      cursor: append ? this.data.nextCursor : undefined
    })
      .then(res => {
        if (version !== this.requestVersion) return;
        const result = res && res.result;
        const page = result && result.data;
        if (!result || result.success !== true || !page || !Array.isArray(page.items)) {
          throw new Error(result && result.errMsg ? result.errMsg : '商品加载失败');
        }
        if (page.items.some(item => !item || typeof item.goodsId !== 'string' || !item.goodsId.trim() ||
            !Number.isSafeInteger(item.priceCents) || item.priceCents < 0)) throw new Error('商品信息不完整');
        const incoming = page.items.map(menuCard);
        const ordered = appendGroups(append ? this.data.filteredGoods : [], incoming, this.data.categories);
        const cursor = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : null;
        const hasMore = page.hasMore === true && Boolean(cursor) && cursor !== this.data.nextCursor;
        this.setData({ filteredGoods:ordered, loading:false, loadingMore:false, nextCursor:cursor,
          hasMore, targetSection:append ? '' : 'section-all' });
      })
      .catch(error => {
        if (version !== this.requestVersion) return;
        console.error('[goods] [loadGoods] 失败:', error);
        this.setData({ loading: false, loadingMore: false, loadError: '商品加载失败，请点击重试' });
      });
  },

  onLoadMore: function() {
    return this.loadGoods({ append: true });
  },

  onRetryMore() {
    this.setData({ loadError:'' });
    return this.onLoadMore();
  },

  onCartIconTap: function(e) {
    if (this.data.submittingAction) return;
    const goodsId = e.currentTarget.dataset.id;
    const item = this.data.filteredGoods.find(goods => goods.goodsId === goodsId);
    if (!item || !item.specConfig) {
      wx.showToast({ title: '商品规格暂不可用', icon: 'none' });
      return;
    }
    const specOptions = normalizeSpecOptions(item.specConfig, item.priceCents);
    const selectedSpec = defaultSpec(specOptions);
    if (!isSelectableSpec(selectedSpec, specOptions)) {
      wx.showToast({ title: '商品规格配置不完整', icon: 'none' });
      return;
    }
    const lines = formatSpecLines(selectedSpec);
    this.setData({
      showSpecPopup: true,
      currentItem: item,
      specSections: specSectionsFor(specOptions),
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
    if (!specKeysFor(this.data.specOptions).includes(spec) || typeof name !== 'string') return;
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
    if (this._writing || submittingAction || !this.data.showSpecPopup || this.pageActive === false) return Promise.resolve(false);
    if (!currentItem || !isSelectableSpec(selectedSpec, specOptions)) {
      wx.showToast({ title: '请先完成规格选择', icon: 'none' });
      return Promise.resolve(false);
    }

    if (!Number.isSafeInteger(calculatePriceCents(currentItem.priceCents, selectedSpec, specOptions))) {
      wx.showToast({ title: '商品价格异常，请刷新', icon: 'none' });
      return Promise.resolve(false);
    }
    this._writing = true;
    const write = this._write = {};
    this.setData({ submittingAction: action });
    return trackCartWrite(cart.sync({ items: [{ goodsId: currentItem.goodsId, spec: selectedSpec, quantity: 1 }] })).then(result => {
      if (this.pageActive === false || write !== this._write) return false;
      if (action === 'buy') {
        return cart.resolveCartItemId(result, currentItem.goodsId, selectedSpec).then(cartItemId => {
          if (this.pageActive === false || write !== this._write) return false;
          this.setData({ showSpecPopup: false });
          wx.navigateTo({
            url: `/pages/checkout/checkout?ids=${encodeURIComponent(cartItemId)}`,
            fail: () => wx.showToast({ title: '进入结算失败，请从购物车继续', icon: 'none' })
          });
          return true;
        });
      }

      wx.showToast({ title: '已加入购物车', icon: 'success' });
      refreshCartCount(this);
      this.setData({ showSpecPopup: false });
      return true;
    }).catch(error => {
      if (this.pageActive === false || write !== this._write) return false;
      if (error.code === 'CART_ITEM_UNRESOLVED') this.setData({ showSpecPopup: false });
      console.error(`[goods] [submitSelectedSpec:${action}] 失败:`, error);
      wx.showToast({ title: error.message || '提交失败', icon: 'none' });
      return false;
    }).finally(() => this.finishWrite(write));
  },

  onCategoryTap(e) {
    const id = e.currentTarget.dataset.id;
    if (!this.data.categories.some(category => category.id === id)) return;
    clearTimeout(this.searchTimer);
    this.searchTimer = null;
    this.setData({ activeCategory:id, queryCategory:id });
    return this.loadGoods();
  },

  // 只在“全部”结果中跟随滚动高亮。分页仍按初始筛选条件查询。
  onGoodsScroll(event) {
    if (!this.pageActive || this.data.queryCategory !== 'all' || this.data.loading) return;
    if (event.detail.anchor) return this.highlightGroup(event.detail.anchor);
    if (this._measuring || typeof wx.createSelectorQuery !== 'function') return;
    const version = this.requestVersion;
    this._measuring = true;
    const query = wx.createSelectorQuery();
    query.select('.goods-scroll').boundingClientRect();
    query.selectAll('.goods-group').boundingClientRect();
    query.exec(([box, groups]) => {
      this._measuring = false;
      if (!this.pageActive || version !== this.requestVersion || !box || !Array.isArray(groups)) return;
      const reached = groups.filter(row => row.top <= box.top + 12);
      const last = reached[reached.length - 1];
      this.highlightGroup(last && last.dataset ? last.dataset.anchor : 'all');
    });
  },
  highlightGroup(id) {
    if (id === 'other') id = 'all';
    const position = this.data.categories.findIndex(c => c.id === id);
    if (position < 0 || id === this.data.activeCategory) return;
    this.setData({ activeCategory:id, targetTab:'tab-' + this.data.categories[Math.max(0, position - 1)].id });
  },

  onSearchInput: function(e) {
    // 在防抖期就让旧查询失效，避免之前的结果短暂覆盖新关键词。
    this.requestVersion += 1;
    this.setData({ activeCategory:'all', queryCategory:'all', targetSection:'', targetTab:'tab-all', searchText: e.detail.value, loading: true, loadingMore: false, loadError: '' });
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
    this.setData({ searchText: '', activeCategory:'all', queryCategory:'all', targetSection:'',targetTab:'tab-all' });
    return this.loadGoods();
  },

  onResetFilters() { return this.onClearSearch(); }
});
