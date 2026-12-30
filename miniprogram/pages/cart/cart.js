'use strict';

const cart = require('../../services/cart');
const { pendingCartWrites, trackCartWrite, showCartCount } = require('../../utils/cart-activity');
const { readOrderMode } = require('../../utils/order-mode');
const { menuCard } = require('../goods/menu-card');
const { prepareAddon, requestAddon } = require('../../utils/checkout-addon');
const {
  specKeysFor, specSectionsFor, SPEC_SECTIONS, normalizeSpecOptions, isSelectableSpec, defaultSpec,
  calculatePriceCents, formatMoney, formatSpecLines
} = require('../../utils/goods-spec');

const { MAX_QUANTITY } = cart;

function withPrice(item) {
  const cents = cart.subtotalCents([{ priceCents: item.priceCents, price: item.price, quantity: 1 }]);
  return { ...item, unitPrice: formatMoney(cents) };
}

function recommendCard(item) {
  const { price: unitPrice, variablePrice, specConfig } = menuCard(item);
  const addon = prepareAddon(item);
  if (addon) return { ...item, unitPrice: formatMoney(addon.cents).replace(/\.00$/, ''), variablePrice: false, specConfig, addon };
  return { ...item, unitPrice, variablePrice, specConfig, addon: null };
}

function recommendationsFor(items, cartItems) {
  const inCart = new Set(cartItems.map(row => row.goodsId));
  return items.filter(item => !inCart.has(item.goodsId));
}

// 仅精简展示用的配件摘要。编辑和提交仍使用完整的原始规格。
function accessorySummary(spec) {
  return SPEC_SECTIONS.slice(2)
    .map(({ key }) => spec[key])
    .filter(value => value && !['不需要', '无需增量', '无'].includes(value))
    .join(' · ');
}

function cartRow(item) {
  const spec = item.specData || cart.parseSpec(item.spec);
  const row = withPrice(item);
  if (!spec || !spec.size) return row;
  return {
    ...row,
    sizeText: spec.size,
    fillingText: spec.filling,
    lowerText: spec.filling2 || '',
    accessoryText: accessorySummary(spec)
  };
}

Page({
  data: {
    orderMode: 'pickup', cartItems: [], recommendItems: [], allChecked: false, totalPrice: '0.00', selectedCount: 0,
    loading: false, cartError: '', recommendLoading: false, recommendError: '', recommendCollapsed: false,
    specSections: SPEC_SECTIONS, specOptions: {}, showSpecPopup: false, currentEditItem: null,
    selectedSpec: {}, currentSpecCore: '', currentSpecExtra: '', editTotalPrice: '',
    isRecommendAdd: false, saving: false, maxQuantity: MAX_QUANTITY
  },

  onShow() {
    this._hidden = false;
    this.setData({ orderMode: readOrderMode(wx), saving: Boolean(this._writing), showSpecPopup: false });
    const checked = this._checkoutSelection;
    this._checkoutSelection = null;
    return this.loadCartData(checked);
  },

  onHide() {
    this._hidden = true;
    this._cartRequest = null;
    this._recommendRequest = null;
    this._refreshAfterWrite = false;
  },

  onUnload() { this.onHide(); },

  loadCartData(checkedIds) {
    if (this._writing) { this._refreshAfterWrite = true; return; }
    return Promise.all([this.retryCart(checkedIds), this.retryRecommend()]);
  },

  async retryCart(checkedIds) {
    if (this._writing) { this._refreshAfterWrite = true; return; }
    const request = this._cartRequest = {};
    this.setData({ loading: true, cartError: '' });
    try {
      const waiting = pendingCartWrites();
      if (waiting) await waiting;
      if (request !== this._cartRequest) return;
      const items = await cart.loadItems(wx);
      if (request !== this._cartRequest) return;
      const rows = items.map(cartRow);
      if (checkedIds instanceof Set) {
        for (const row of rows) row.checked = checkedIds.has(row._id);
      }
      this.calculateTotal(rows);
      showCartCount(wx, rows);
      this.setData({ loading: false });
    } catch (_) {
      if (request !== this._cartRequest) return;
      this.calculateTotal([]);
      showCartCount(wx, []);
      this.setData({ loading: false, cartError: '购物车加载失败，请点击重试' });
    }
  },

  async retryRecommend() {
    const request = this._recommendRequest = {};
    this.setData({ recommendLoading: true, recommendError: '' });
    try {
      const waiting = pendingCartWrites();
      if (waiting) await waiting;
      if (request !== this._recommendRequest) return;
      const items = await cart.loadRecommendations(wx, 'cart');
      if (request !== this._recommendRequest) return;
      // 同时兼容仍返回通用候选的旧服务，页面也过滤一次车内同款。
      this._recommendations = items.map(recommendCard);
      this.setData({ recommendItems: recommendationsFor(this._recommendations, this.data.cartItems), recommendLoading: false });
    } catch (_) {
      if (request !== this._recommendRequest) return;
      this._recommendations = [];
      this.setData({ recommendItems: [], recommendLoading: false, recommendError: '推荐商品加载失败，请点击重试' });
    }
  },

  toggleRecommendations() {
    this.setData({ recommendCollapsed: !this.data.recommendCollapsed });
  },

  onBrowseGoods() {
    wx.switchTab({ url: '/pages/goods/goods' });
  },

  onItemTap(e) {
    const item = this.data.cartItems.find(row => row._id === e.currentTarget.dataset.id);
    if (item) this.openEditor(item, false);
  },

  onRecommendItemTap(e) {
    const item = this.data.recommendItems.find(row => row.goodsId === e.currentTarget.dataset.goodsId);
    if (!item || !item.specConfig || this._hidden || this.data.saving || this.data.loading ||
        this.data.cartError || this.data.recommendLoading) return;
    if (!item.addon) return this.openEditor(item, true);
    if (!this.data.selectedCount) {
      wx.showToast({title:'请先勾选要一起结算的商品',icon:'none'});
      return;
    }
    wx.showModal({
      title:'加价购 · 每单限一件',
      content:item.addon.name + '，与已勾选商品一起结算。可在结算页取消加购。',
      confirmText:'一起结算', confirmColor:'#761f26',
      success: result => {
        if (result.confirm && !this._hidden && !this.data.recommendLoading && this.data.recommendItems.includes(item)) {
          this.checkoutSelection(item.addon);
        }
      }
    });
  },

  openEditor(item, adding) {
    if (this.data.saving || this.data.loading || this.data.cartError) return;
    const base = adding ? item.priceCents : item.currentBasePriceCents;
    const options = normalizeSpecOptions(item.specConfig, base);
    const saved = adding ? null : item.specData || cart.parseSpec(item.spec);
    const spec = defaultSpec(options);
    // 商家改了夹心层数或口味，保留仍然可选的部分，其他项需经顾客重新确认。
    if (saved) {
      for (const key of specKeysFor(options)) {
        if (options[key].some(option => option.name === saved[key])) spec[key] = saved[key];
      }
    }
    if (!isSelectableSpec(spec, options) || !Number.isSafeInteger(base) || base < 0) {
      wx.showToast({ title: '商品规格已变更，请刷新重试', icon: 'none' });
      return;
    }
    if (!adding && !isSelectableSpec(saved, options)) {
      wx.showToast({ title: '规格已更新，请重新确认', icon: 'none' });
    }
    this.setData({
      showSpecPopup: true, isRecommendAdd: adding, currentEditItem: { ...item, basePriceCents: base },
      specSections: specSectionsFor(options), specOptions: options
    });
    this.selectSpec(spec);
  },

  selectSpec(selectedSpec) {
    const lines = formatSpecLines(selectedSpec);
    const cents = calculatePriceCents(this.data.currentEditItem.basePriceCents, selectedSpec, this.data.specOptions);
    this.setData({
      selectedSpec, currentSpecCore: lines.core, currentSpecExtra: accessorySummary(selectedSpec),
      editTotalPrice: formatMoney(cents)
    });
  },

  onSpecOptionTap(e) {
    if (this.data.saving) return;
    const { spec, name } = e.currentTarget.dataset;
    const options = this.data.specOptions[spec];
    if (!specKeysFor(this.data.specOptions).includes(spec) || !Array.isArray(options) || !options.some(option => option.name === name)) return;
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
    const patch = {
      cartItems, selectedCount, totalPrice: formatMoney(cart.subtotalCents(selected)),
      allChecked: cartItems.length > 0 && cartItems.every(row => row.checked)
    };
    // 重新读取或增删行时同步推荐，勾选和改数量不重传商品规格。
    if (this._recommendations && (this.data.loading || cartItems.length !== this.data.cartItems.length)) {
      patch.recommendItems = recommendationsFor(this._recommendations, cartItems);
    }
    this.setData(patch);
  },

  toggleCheck(e) {
    if (this.data.saving || this.data.loading || this.data.cartError) return;
    const id = e.currentTarget.dataset.id;
    this.calculateTotal(this.data.cartItems.map(row => row._id === id ? { ...row, checked: !row.checked } : row));
  },

  toggleAllCheck() {
    if (this.data.saving || this.data.loading || this.data.cartError) return;
    this.calculateTotal(this.data.cartItems.map(row => ({ ...row, checked: !this.data.allChecked })));
  },

  onRemove(e) {
    if (this._hidden || this.data.saving || this.data.loading || this.data.cartError) return;
    const id = e.currentTarget.dataset.id;
    const item = this.data.cartItems.find(row => row._id === id);
    if (!item || !cart.isCartId(id)) return;
    wx.showModal({
      title: '移出购物车？',
      content: '将移除「' + item.name + '」共 ' + item.quantity + ' 件。',
      confirmText: '移除',
      confirmColor: '#ad304c',
      success: result => {
        if (!result.confirm || this._hidden || !this.data.cartItems.includes(item)) return;
        this.saveCart({ deleteId: id }, this.data.cartItems.filter(row => row._id !== id));
      }
    });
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
    // 移除只走明确确认的入口，避免快速连点减号删掉最后一件。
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
      await trackCartWrite(cart.sync(data, wx));
      if (optimisticItems && !this._hidden && !this._refreshAfterWrite) showCartCount(wx, optimisticItems);
      if (!optimisticItems && !this._hidden) {
        reload = true;
        wx.showToast({ title: this.data.isRecommendAdd ? '已加入购物车' : '规格已更新', icon: 'success' });
        this.setData({ showSpecPopup: false });
      }
    } catch (_) {
      if (!this._hidden) {
        if (optimisticItems) this.calculateTotal(previous);
        showCartCount(wx, []);
        this.setData({ showSpecPopup: false, cartError: '更新未确认，点击重新加载购物车' });
      }
    } finally {
      this._writing = false;
      if (!this._hidden) this.setData({ saving: false });
      if (!this._hidden && (reload || this._refreshAfterWrite)) {
        this._refreshAfterWrite = false;
        // 同页改规格或添加推荐商品后，仅恢复原先勾选且仍存在的记录。
        const checked = reload ? new Set(previous.filter(row => row.checked).map(row => row._id)) : null;
        await this.loadCartData(checked);
      } else if (!this._hidden && !this.data.cartError && data.deleteId) await this.retryRecommend();
    }
  },

  goToCheckout() {
    return this.checkoutSelection();
  },

  checkoutSelection(addon) {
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
    if (this._navigating) return;
    this._navigating = true;
    const cancelAddon = addon && requestAddon(ids, addon);
    wx.navigateTo({
      url: '/pages/checkout/checkout?ids=' + encodeURIComponent(ids.join(',')),
      // 从结算返回仅恢复仍在购物车中的原有记录，已下单的行由服务端移除。
      success: () => { this._checkoutSelection = new Set(ids); },
      fail: () => {
        if (cancelAddon) cancelAddon();
        wx.showToast({ title: '无法打开结算页，请重试', icon: 'none' });
      },
      complete: () => { this._navigating = false; }
    });
  }
});
