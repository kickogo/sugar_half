'use strict';

const cart = require('../../services/cart');
const {
  SPEC_KEYS, SPEC_SECTIONS, normalizeSpecOptions, isSelectableSpec, defaultSpec,
  calculatePriceCents, formatMoney, formatSpecLines
} = require('../../utils/goods-spec');

const { MAX_QUANTITY } = cart;

Page({
  data: {
    cartItems: [], recommendItems: [], allChecked: false, totalPrice: '0.00', selectedCount: 0,
    loading: false, cartError: '', recommendLoading: false, recommendError: '',
    specSections: SPEC_SECTIONS, specOptions: {}, showSpecPopup: false, currentEditItem: null,
    selectedSpec: {}, currentSpecCore: '', currentSpecExtra: '', editTotalPrice: '',
    isRecommendAdd: false, saving: false, maxQuantity: MAX_QUANTITY
  },

  onShow() {
    this._hidden = false;
    this.setData({ saving: Boolean(this._writing), showSpecPopup: false });
    return this.loadCartData();
  },

  onHide() {
    this._hidden = true;
    this._cartRequest = null;
    this._recommendRequest = null;
    this._refreshAfterWrite = false;
  },

  onUnload() { this.onHide(); },

  loadCartData() {
    return Promise.all([this.retryCart(), this.retryRecommend()]);
  },

  async retryCart() {
    if (this._writing) { this._refreshAfterWrite = true; return; }
    const request = this._cartRequest = {};
    this.setData({ loading: true, cartError: '' });
    try {
      const items = await cart.loadItems(wx);
      if (request !== this._cartRequest) return;
      this.calculateTotal(items);
      this.setData({ loading: false });
    } catch (_) {
      if (request !== this._cartRequest) return;
      this.calculateTotal([]);
      this.setData({ loading: false, cartError: '购物车加载失败，请点击重试' });
    }
  },

  async retryRecommend() {
    const request = this._recommendRequest = {};
    this.setData({ recommendLoading: true, recommendError: '' });
    try {
      const items = await cart.loadRecommendations(wx);
      if (request !== this._recommendRequest) return;
      this.setData({ recommendItems: items, recommendLoading: false });
    } catch (_) {
      if (request !== this._recommendRequest) return;
      this.setData({ recommendItems: [], recommendLoading: false, recommendError: '推荐商品加载失败，请点击重试' });
    }
  },

  onItemTap(e) {
    const item = this.data.cartItems.find(row => row._id === e.currentTarget.dataset.id);
    if (item) this.openEditor(item, false);
  },

  onRecommendItemTap(e) {
    const item = this.data.recommendItems.find(row => row.goodsId === e.currentTarget.dataset.goodsId);
    if (item) this.openEditor(item, true);
  },

  openEditor(item, adding) {
    if (this.data.saving || this.data.loading || this.data.cartError) return;
    const options = normalizeSpecOptions(item.specConfig);
    const spec = adding ? defaultSpec(options) : item.specData || cart.parseSpec(item.spec);
    const base = adding ? item.priceCents : item.currentBasePriceCents;
    if (!isSelectableSpec(spec, options) || !Number.isSafeInteger(base) || base < 0) {
      wx.showToast({ title: '商品规格已变更，请刷新重试', icon: 'none' });
      return;
    }
    this.setData({
      showSpecPopup: true, isRecommendAdd: adding, currentEditItem: { ...item, basePriceCents: base },
      specOptions: options
    });
    this.selectSpec(spec);
  },

  selectSpec(selectedSpec) {
    const lines = formatSpecLines(selectedSpec);
    const cents = calculatePriceCents(this.data.currentEditItem.basePriceCents, selectedSpec, this.data.specOptions);
    this.setData({
      selectedSpec, currentSpecCore: lines.core, currentSpecExtra: lines.extra,
      editTotalPrice: formatMoney(cents)
    });
  },

  onSpecOptionTap(e) {
    if (this.data.saving) return;
    const { spec, name } = e.currentTarget.dataset;
    const options = this.data.specOptions[spec];
    if (!SPEC_KEYS.includes(spec) || !Array.isArray(options) || !options.some(option => option.name === name)) return;
    this.selectSpec({ ...this.data.selectedSpec, [spec]: name });
  },

  onCloseSpecPopup() {
    if (!this.data.saving) this.setData({ showSpecPopup: false });
  },

  onConfirmSpecEdit() {
    const { currentEditItem: item, selectedSpec, specOptions, isRecommendAdd, showSpecPopup } = this.data;
    if (!showSpecPopup || !item || !isSelectableSpec(selectedSpec, specOptions)) return;
    const row = isRecommendAdd
      ? { goodsId: item.goodsId, spec: selectedSpec, quantity: 1 }
      : { _id: item._id, spec: selectedSpec, quantity: item.quantity };
    return this.saveCart({ items: [row] });
  },

  calculateTotal(cartItems = this.data.cartItems) {
    const selected = cartItems.filter(row => row.checked);
    const selectedCount = selected.reduce((count, row) => count + row.quantity, 0);
    this.setData({
      cartItems, selectedCount, totalPrice: formatMoney(cart.subtotalCents(selected)),
      allChecked: cartItems.length > 0 && cartItems.every(row => row.checked)
    });
  },

  toggleCheck(e) {
    if (this.data.saving) return;
    const id = e.currentTarget.dataset.id;
    this.calculateTotal(this.data.cartItems.map(row => row._id === id ? { ...row, checked: !row.checked } : row));
  },

  toggleAllCheck() {
    if (this.data.saving) return;
    this.calculateTotal(this.data.cartItems.map(row => ({ ...row, checked: !this.data.allChecked })));
  },

  decrease(e) { return this.changeQuantity(e.currentTarget.dataset.id, -1); },
  increase(e) { return this.changeQuantity(e.currentTarget.dataset.id, 1); },

  changeQuantity(id, delta) {
    if (this.data.saving || this.data.loading || this.data.cartError) return;
    const items = this.data.cartItems;
    const item = items.find(row => row._id === id);
    if (!item || !cart.isCartId(id) || !Number.isInteger(item.quantity)) return;
    const quantity = item.quantity + delta;
    if (quantity > MAX_QUANTITY) {
      wx.showToast({ title: '同款最多购买 99 件', icon: 'none' });
      return;
    }
    if (quantity === 0) return this.saveCart({ deleteId: id }, items.filter(row => row !== item));
    if (quantity < 1) return;
    return this.saveCart({
      items: [{ _id: id, spec: item.specData || item.spec, quantity }]
    }, items.map(row => row === item ? { ...row, quantity } : row));
  },

  async saveCart(data, optimisticItems) {
    if (this._hidden || this._writing || this.data.loading || this.data.cartError) return;
    this._writing = true;
    this._cartRequest = null;
    const previous = this.data.cartItems;
    this.setData({ saving: true });
    if (optimisticItems) this.calculateTotal(optimisticItems);
    let reload = false;
    try {
      await cart.sync(data, wx);
      if (!optimisticItems && !this._hidden) {
        reload = true;
        wx.showToast({ title: this.data.isRecommendAdd ? '已加入购物车' : '规格已更新', icon: 'success' });
        this.setData({ showSpecPopup: false });
      }
    } catch (_) {
      if (!this._hidden) {
        if (optimisticItems) this.calculateTotal(previous);
        this.setData({ showSpecPopup: false, cartError: '更新未确认，点击重新加载购物车' });
      }
    } finally {
      this._writing = false;
      if (!this._hidden) this.setData({ saving: false });
      if (!this._hidden && (reload || this._refreshAfterWrite)) {
        this._refreshAfterWrite = false;
        await this.retryCart();
      }
    }
  },

  goToCheckout() {
    if (this.data.saving || this.data.loading || this.data.cartError) return;
    const selected = this.data.cartItems.filter(item => item.checked);
    if (cart.subtotalCents(selected) === null || selected.some(row => !cart.isCartId(row._id))) {
      wx.showToast({ title: '商品信息异常，请刷新', icon: 'none' });
      return;
    }
    const ids = selected.map(item => item._id);
    if (!ids.length) {
      wx.showToast({ title: '请选择商品', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/checkout/checkout?ids=' + encodeURIComponent(ids.join(',')) });
  }
});
