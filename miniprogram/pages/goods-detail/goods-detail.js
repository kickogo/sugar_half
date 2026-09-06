'use strict';

const {
  SPEC_KEYS, calculatePriceCents, defaultSpec, formatMoney, formatSpecLines,
  isSameSpec, isSelectableSpec, normalizeSpecOptions, optionName
} = require('../../utils/goods-spec');

function resultOf(response) { return response && response.result && typeof response.result === 'object' ? response.result : null; }
function safeDecode(value) { try { return decodeURIComponent(value); } catch (_) { return ''; } }

Page({
  data: {
    goodsId: '', loading: true, loadError: '', unavailable: false, product: null, images: [], currentImage: 0,
    specOptions: {}, selectedSpec: {}, quantity: 1, totalPriceCents: 0, totalPrice: '0.00', canPurchase: false,
    currentSpecCore: '', currentSpecExtra: '', submittingAction: '',
    specSections: [
      { key: 'size', label: '份量' }, { key: 'filling', label: '夹心' }, { key: 'card', label: '插牌 / 生日帽' },
      { key: 'candle', label: '蜡烛' }, { key: 'mention', label: '贺卡' }, { key: 'packaging', label: '包装' }, { key: 'cream', label: '奶油加量' }
    ]
  },

  onLoad(options) {
    this._active = true;
    this._sequence = 0;
    this._submitSequence = 0;
    this._skipFirstShow = true;
    this.setData({ goodsId: safeDecode((options && options.id) || '') });
    this.loadProduct();
  },
  onShow() {
    this._active = true;
    if (this._skipFirstShow) { this._skipFirstShow = false; return; }
    this.loadProduct();
  },
  onHide() { this.deactivate(); },
  onUnload() { this.deactivate(); },
  deactivate() { this._active = false; this._sequence += 1; this._submitSequence += 1; this.setData({ submittingAction: '' }); },

  loadProduct() {
    const sequence = ++this._sequence;
    this._submitSequence += 1;
    this.setData({ loading: true, loadError: '', unavailable: false, submittingAction: '' });
    return wx.cloud.callFunction({ name: 'getGoodsDetail', data: { goodsId: this.data.goodsId } }).then(response => {
      if (!this._active || sequence !== this._sequence) return;
      const result = resultOf(response);
      const product = result && result.data && result.data.product;
      if (!result || !result.success || !product) {
        const error = new Error(result && result.errMsg || '商品详情加载失败');
        error.code = result && result.code;
        throw error;
      }
      const specOptions = normalizeSpecOptions(product.specConfig);
      const selectedSpec = defaultSpec(specOptions);
      const lines = formatSpecLines(selectedSpec);
      const canPurchase = isSelectableSpec(selectedSpec, specOptions);
      const priceCents = canPurchase ? calculatePriceCents(product.priceCents, selectedSpec, specOptions) : NaN;
      this.setData({
        loading: false, product, images: [product.imageUrl, ...(product.detailImageUrls || [])], currentImage: 0,
        specOptions, selectedSpec, quantity: 1, canPurchase, currentSpecCore: lines.core, currentSpecExtra: lines.extra,
        totalPriceCents: Number.isSafeInteger(priceCents) ? priceCents : 0,
        totalPrice: formatMoney(priceCents)
      });
    }).catch(error => {
      if (!this._active || sequence !== this._sequence) return;
      const unavailable = error && error.code === 'GOODS_UNAVAILABLE';
      this.setData({ loading: false, product: null, images: [], canPurchase: false, unavailable, loadError: unavailable ? '商品已下架或不存在' : '加载失败，请点击重试' });
    });
  },

  onSwiperChange(e) { this.setData({ currentImage: e.detail.current }); },
  onSpecOptionTap(e) {
    if (this.data.submittingAction) return;
    const { spec, name } = e.currentTarget.dataset;
    const options = this.data.specOptions[spec];
    if (!SPEC_KEYS.includes(spec) || !Array.isArray(options) || !options.some(option => optionName(option) === name)) return;
    const selectedSpec = { ...this.data.selectedSpec, [spec]: name };
    const lines = formatSpecLines(selectedSpec);
    this.setData({ selectedSpec, currentSpecCore: lines.core, currentSpecExtra: lines.extra });
    this.recalculate();
  },
  recalculate() {
    const canPurchase = Boolean(this.data.product) && isSelectableSpec(this.data.selectedSpec, this.data.specOptions);
    const unitCents = canPurchase ? calculatePriceCents(this.data.product.priceCents, this.data.selectedSpec, this.data.specOptions) : NaN;
    const totalCents = Number.isSafeInteger(unitCents) && Number.isSafeInteger(unitCents * this.data.quantity) ? unitCents * this.data.quantity : NaN;
    this.setData({ canPurchase: canPurchase && Number.isSafeInteger(totalCents), totalPriceCents: Number.isSafeInteger(totalCents) ? totalCents : 0, totalPrice: formatMoney(totalCents) });
  },
  changeQuantity(e) {
    if (this.data.submittingAction) return;
    const delta = Number(e.currentTarget.dataset.delta);
    const quantity = Math.max(1, Math.min(99, this.data.quantity + delta));
    this.setData({ quantity });
    this.recalculate();
  },
  resolveCartItemId(syncResult, goodsId, selectedSpec) {
    const direct = syncResult && syncResult.data && syncResult.data.cartItemId;
    if (typeof direct === 'string' && direct) return Promise.resolve(direct);
    return wx.cloud.callFunction({ name: 'getCartList', data: {} }).then(response => {
      const result = resultOf(response);
      const matches = result && result.success && Array.isArray(result.data) ? result.data.filter(item => (
        item && item.goodsId === goodsId && isSameSpec(item.specData || item.spec, selectedSpec)
      )) : [];
      if (matches.length !== 1 || typeof matches[0]._id !== 'string') throw new Error('商品已加入购物车，请从购物车继续结算');
      return matches[0]._id;
    });
  },
  submit(action) {
    if (!['cart', 'buy'].includes(action) || this.data.submittingAction || !this.data.product) return Promise.resolve(false);
    if (!this.data.canPurchase || !isSelectableSpec(this.data.selectedSpec, this.data.specOptions)) {
      wx.showToast({ title: '请选择完整有效的商品规格', icon: 'none' });
      return Promise.resolve(false);
    }
    const sequence = ++this._submitSequence;
    const goodsId = this.data.goodsId;
    const selectedSpec = { ...this.data.selectedSpec };
    const quantity = this.data.quantity;
    this.setData({ submittingAction: action });
    return wx.cloud.callFunction({ name: 'syncCart', data: { items: [{ goodsId, spec: selectedSpec, quantity }] } })
      .then(response => {
        const result = resultOf(response);
        if (!result || !result.success) { const error = new Error(result && result.errMsg || '提交失败'); error.code = result && result.code; throw error; }
        if (action === 'buy') return this.resolveCartItemId(result, goodsId, selectedSpec).then(cartItemId => {
          if (!this._active || sequence !== this._submitSequence) return false;
          this.setData({ submittingAction: '' });
          wx.navigateTo({ url: `/pages/checkout/checkout?ids=${encodeURIComponent(cartItemId)}`, fail: () => wx.showToast({ title: '无法打开结算页', icon: 'none' }) });
          return true;
        });
        if (!this._active || sequence !== this._submitSequence) return false;
        wx.showToast({ title: '已加入购物车', icon: 'success' });
        return true;
      }).catch(error => {
        if (!this._active || sequence !== this._submitSequence) return false;
        wx.showToast({ title: error.message || '提交失败', icon: 'none' });
        return false;
      }).finally(() => { if (this._active && sequence === this._submitSequence) this.setData({ submittingAction: '' }); });
  },
  onAddCart() { return this.submit('cart'); },
  onBuyNow() { return this.submit('buy'); },
  onBackToGoods() { wx.switchTab({ url: '/pages/goods/goods' }); }
});
