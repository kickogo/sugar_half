'use strict';

const staffService = require('../../services/staff');
const storage = require('../../services/storage');
const catalog = require('../../services/catalog-admin');

const SECTIONS = Object.freeze([
  { key: 'size', label: '份量', priced: true }, { key: 'filling', label: '夹心', priced: false },
  { key: 'card', label: '插牌 / 生日帽', priced: false }, { key: 'candle', label: '蜡烛', priced: false },
  { key: 'mention', label: '贺卡', priced: false }, { key: 'packaging', label: '包装', priced: true },
  { key: 'cream', label: '奶油加量', priced: true }
]);

function defaultForm() {
  return {
    name: '', priceYuan: '', imageUrl: '', detailImageUrls: [], category: 'birthday',
    desc: '', isRecommend: false, addonEnabled: false, addonPriceYuan: '',
    specConfig: {
      size: [{ name: '标准', priceYuan: '0' }],
      filling: [{ name: '无夹心', priceYuan: '' }],
      card: [{ name: '不需要', priceYuan: '' }],
      candle: [{ name: '不需要', priceYuan: '' }],
      mention: [{ name: '不需要', priceYuan: '' }],
      packaging: [{ name: '标准包装', priceYuan: '0' }],
      cream: [{ name: '标准', priceYuan: '0' }]
    }
  };
}

function yuanToCents(value) {
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function safeDecode(value) { try { return decodeURIComponent(value); } catch (_) { return ''; } }
function optionPriceYuan(option) {
  if (option && Number.isSafeInteger(option.priceDeltaCents) && option.priceDeltaCents >= 0) return (option.priceDeltaCents / 100).toFixed(2);
  const legacyCents = option && typeof option.price === 'number' ? option.price * 100 : NaN;
  return Number.isSafeInteger(legacyCents) && legacyCents >= 0 ? (legacyCents / 100).toFixed(2) : '';
}
function toForm(product) {
  const form = defaultForm();
  const priceYuan = Number.isSafeInteger(product.priceCents) && product.priceCents >= 0
    ? (product.priceCents / 100).toFixed(2)
    : '';
  Object.assign(form, {
    name: product.name || '', priceYuan, imageUrl: product.imageUrl || '',
    detailImageUrls: Array.isArray(product.detailImageUrls) ? product.detailImageUrls : [],
    category: product.category || '', desc: product.desc || '', isRecommend: product.isRecommend === true,
    addonEnabled: product.addonEnabled === true,
    addonPriceYuan: Number.isSafeInteger(product.addonPriceCents) ? (product.addonPriceCents / 100).toFixed(2) : ''
  });
  const storedSpecConfig = product.specConfig && typeof product.specConfig === 'object' ? product.specConfig : {};
  SECTIONS.forEach(section => {
    const options = Array.isArray(storedSpecConfig[section.key]) ? storedSpecConfig[section.key] : [];
    form.specConfig[section.key] = options.map(option => section.priced
      ? { name: option && option.name || '', priceYuan: optionPriceYuan(option) }
      : { name: typeof option === 'string' ? option : '', priceYuan: '' });
  });
  return form;
}
function toProduct(form) {
  const name = String(form.name || '').trim();
  if (!name) throw new Error('请填写商品名称');
  const category = String(form.category || '').trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(category)) throw new Error('请检查商品分类编号');
  const desc = String(form.desc || '').trim();
  if (/[\u0000-\u001f\u007f]/.test(desc)) throw new Error('商品描述请使用单行文字');
  const priceCents = yuanToCents(form.priceYuan);
  if (priceCents === null) throw new Error('请输入有效的基础价格（最多两位小数）');
  if (priceCents > 10000000) throw new Error('基础价格不能超过 10 万元');
  if (!form.imageUrl) throw new Error('请上传一张商品主图');
  const addonPriceCents = form.addonEnabled ? yuanToCents(form.addonPriceYuan) : null;
  if (form.addonEnabled && (addonPriceCents === null || addonPriceCents >= priceCents)) throw new Error('加价购价格必须低于基础价格');
  const specConfig = {};
  SECTIONS.forEach(section => {
    const options = form.specConfig[section.key] || [];
    if (!options.length) throw new Error(`${section.label}至少需要一个选项`);
    const names = new Set();
    specConfig[section.key] = options.map(option => {
      const name = String(option.name || '').trim();
      if (!name) throw new Error(`${section.label}存在空选项`);
      if (names.has(name)) throw new Error(section.label + '存在重复选项');
      names.add(name);
      if (!section.priced) return name;
      const priceDeltaCents = yuanToCents(option.priceYuan);
      if (priceDeltaCents === null || priceDeltaCents > 1000000) throw new Error(`${section.label}加价无效`);
      return { name, priceDeltaCents };
    });
  });
  return { name, priceCents, imageUrl: form.imageUrl, detailImageUrls: form.detailImageUrls, category, desc, isRecommend: form.isRecommend,
    addonEnabled: form.addonEnabled === true, addonPriceCents, specConfig };
}

function emptyEditor() {
  return {
    authorized: false, version: 0, loadState: 'idle', loadError: '',
    submitting: false, submitError: '', uploading: false, dirty: false, form: defaultForm()
  };
}

Page({
  data: {
    capabilityState: 'idle', capabilityError: '', goodsId: '', sections: SECTIONS,
    ...emptyEditor()
  },

  onLoad(options) {
    this._active = true;
    this._skipFirstShow = true;
    this._sequence = 0;
    this._capabilitySequence = 0;
    this.setData({ goodsId: safeDecode((options && options.id) || '') });
    return this.checkCapabilities();
  },

  onShow() {
    this._active = true;
    if (this._skipFirstShow) {
      this._skipFirstShow = false;
      return;
    }
    return this.checkCapabilities();
  },

  onHide() { this.deactivate(); },
  onUnload() { this.deactivate(); },

  deactivate() {
    this._active = false;
    this._capabilitySequence += 1;
    this.clearProtected('idle');
  },

  clearProtected(capabilityState, capabilityError = '') {
    this._sequence += 1;
    this._picker = null;
    this._reload = null;
    clearTimeout(this._backTimer);
    if (this.data.dirty && wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
    this.setData({ ...emptyEditor(), capabilityState, capabilityError });
  },

  async checkCapabilities() {
    if (!this._active) return;
    const sequence = ++this._capabilitySequence;
    this.clearProtected('loading');
    try {
      const capability = await staffService.getCapabilities();
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (!capability.canUseStaffWorkbench || !['admin', 'super_admin'].includes(capability.role)) return this.revokeAndExit('运营工作台已不可用');
      this.setData({ capabilityState: 'success', authorized: true });
      if (this.data.goodsId) return this.loadProduct();
      this.setData({ loadState: 'success' });
    } catch (error) {
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      this.clearProtected('error', error.message || '权限校验失败');
    }
  },

  revokeAndExit(message) {
    this._capabilitySequence += 1;
    this.clearProtected('error', message || '无法访问商品管理');
    wx.showToast({ title: this.data.capabilityError, icon: 'none' });
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
  },

  async loadProduct() {
    if (!this._active || !this.data.authorized || !this.data.goodsId) return;
    const sequence = ++this._sequence;
    if (this.data.dirty && wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
    this.setData({ loadState: 'loading', loadError: '', submitError: '', dirty: false });
    try {
      const result = await catalog.get(this.data.goodsId);
      if (!this._active || sequence !== this._sequence) return;
      this.setData({ loadState: 'success', version: result.product.version, form: toForm(result.product) });
    } catch (error) {
      if (!this._active || sequence !== this._sequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({ loadState: 'error', loadError: error.message || '商品加载失败' });
    }
  },

  onRetry() { return this.checkCapabilities(); },

  onRetryProduct() {
    if (!this._active || !this.data.authorized || this.data.submitting || this.data.uploading || this._reload || this._picker) return;
    if (!this.data.dirty) return this.loadProduct();
    const prompt = this._reload = {};
    wx.showModal({
      title: '重新加载商品',
      content: '本次未保存的修改将丢失，确定继续吗？',
      confirmText: '重新加载',
      success: result => {
        if (this._reload !== prompt) return;
        this._reload = null;
        if (result.confirm) return this.loadProduct();
      },
      fail: () => { if (this._reload === prompt) this._reload = null; }
    });
  },

  canEdit() {
    return this._active && this.data.authorized && this.data.loadState === 'success'
      && !this.data.submitting && !this._reload && !this._picker;
  },

  markDirty(patch) {
    if (!this.canEdit()) return;
    if (!this.data.dirty && wx.enableAlertBeforeUnload) {
      wx.enableAlertBeforeUnload({ message: '商品尚未保存，确认离开吗？' });
    }
    this.setData({ ...patch, dirty: true });
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    if (['name', 'priceYuan', 'category', 'desc', 'addonPriceYuan'].includes(field)) this.markDirty({ ['form.' + field]: e.detail.value });
  },

  onRecommendChange(e) { this.markDirty({ 'form.isRecommend': e.detail.value }); },

  onAddonChange(e) { this.markDirty({ 'form.addonEnabled': e.detail.value }); },

  onSpecInput(e) {
    const { key, index, field } = e.currentTarget.dataset;
    const section = SECTIONS.find(item => item.key === key);
    if (!section || !this.data.form.specConfig[key][index]) return;
    if (field !== 'name' && !(section.priced && field === 'priceYuan')) return;
    this.markDirty({ ['form.specConfig.' + key + '[' + index + '].' + field]: e.detail.value });
  },

  onAddOption(e) {
    const key = e.currentTarget.dataset.key;
    const section = SECTIONS.find(item => item.key === key);
    if (!section || !this.canEdit()) return;
    const options = this.data.form.specConfig[key];
    if (options.length >= 30) return wx.showToast({ title: '每组最多添加 30 项', icon: 'none' });
    this.markDirty({ ['form.specConfig.' + key]: [...options, { name: '', priceYuan: section.priced ? '0' : '' }] });
  },

  onRemoveOption(e) {
    const { key, index } = e.currentTarget.dataset;
    if (!this.canEdit() || !SECTIONS.some(item => item.key === key)) return;
    const options = this.data.form.specConfig[key].filter((_, position) => position !== Number(index));
    if (!options.length) return wx.showToast({ title: '每组至少保留一个选项', icon: 'none' });
    this.markDirty({ ['form.specConfig.' + key]: options });
  },

  chooseImage(e) {
    if (!this.canEdit() || this.data.uploading) return;
    const slot = e.currentTarget.dataset.slot;
    if (slot !== 'main' && (slot !== 'detail' || this.data.form.detailImageUrls.length >= 2)) return;
    const picker = this._picker = {};
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sizeType: ['compressed'],
      success: result => {
        if (this._picker !== picker) return;
        this._picker = null;
        if (!this.canEdit()) return;
        const file = result.tempFiles && result.tempFiles[0];
        if (!file || file.size > 10 * 1024 * 1024 || !/\.(jpe?g|png|webp)$/i.test(file.tempFilePath)) {
          return wx.showToast({ title: '请选择 10MB 内的 JPG、PNG 或 WebP 图片', icon: 'none' });
        }
        return this.uploadImage(file.tempFilePath, slot);
      },
      fail: error => {
        if (this._picker !== picker) return;
        this._picker = null;
        if (!/cancel/i.test(error && error.errMsg)) wx.showToast({ title: '选择图片失败，请重试', icon: 'none' });
      }
    });
  },

  async uploadImage(filePath, slot) {
    if (!this.canEdit() || this.data.uploading) return;
    const sequence = this._sequence;
    this.setData({ uploading: true });
    try {
      // 选图期间权限可能发生变化，上传前再次确认。
      const capability = await staffService.getCapabilities();
      if (!this.canEdit() || sequence !== this._sequence) return;
      if (!capability.canUseStaffWorkbench || !['admin', 'super_admin'].includes(capability.role)) return this.revokeAndExit('运营工作台已不可用');
      const fileID = await storage.uploadImage(wx, 'product-images', filePath);
      if (!this.canEdit() || sequence !== this._sequence) return;
      if (slot === 'main') this.markDirty({ 'form.imageUrl': fileID });
      else this.markDirty({ 'form.detailImageUrls': [...this.data.form.detailImageUrls, fileID] });
    } catch (error) {
      if (!this._active || sequence !== this._sequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      const title = error.code === 'FILE_PATH_MISMATCH' ? error.message : '图片上传失败，请重试';
      wx.showToast({ title, icon: 'none' });
    } finally {
      if (this._active && sequence === this._sequence) this.setData({ uploading: false });
    }
  },

  onRemoveImage(e) {
    if (!this.canEdit() || this.data.uploading) return;
    const { slot, index } = e.currentTarget.dataset;
    if (slot === 'main') this.markDirty({ 'form.imageUrl': '' });
    else this.markDirty({ 'form.detailImageUrls': this.data.form.detailImageUrls.filter((_, i) => i !== Number(index)) });
  },

  async onSubmit() {
    if (!this.canEdit() || this.data.uploading) return;
    let product;
    try {
      product = toProduct(this.data.form);
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' });
      return;
    }
    this.setData({ submitting: true, submitError: '' });
    const sequence = this._sequence;
    try {
      const result = this.data.goodsId
        ? await catalog.update(this.data.goodsId, this.data.version, product)
        : await catalog.create(product);
      if (!this._active || sequence !== this._sequence) return;
      this.setData({ dirty: false, version: result.version, goodsId: result.goodsId });
      if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
      wx.showToast({ title: '保存成功', icon: 'success' });
      this._backTimer = setTimeout(() => {
        if (!this._active || sequence !== this._sequence) return;
        wx.navigateBack({
          delta: 1,
          fail: () => {
            if (this._active && sequence === this._sequence) this.setData({ submitting: false });
          }
        });
      }, 500);
    } catch (error) {
      if (!this._active || sequence !== this._sequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      const message = error.message || '保存失败';
      this.setData({ submitting: false, submitError: message });
      wx.showToast({ title: message, icon: 'none' });
    }
  }
});

module.exports = { SECTIONS, defaultForm, toForm, toProduct, yuanToCents };
