'use strict';

const staffService = require('../../services/staff');
const catalog = require('../../services/catalog-admin');

const SECTIONS = Object.freeze([
  { key: 'size', label: '份量', priced: true }, { key: 'filling', label: '夹心', priced: false },
  { key: 'card', label: '插牌 / 生日帽', priced: false }, { key: 'candle', label: '蜡烛', priced: false },
  { key: 'mention', label: '贺卡', priced: false }, { key: 'packaging', label: '包装', priced: true },
  { key: 'cream', label: '奶油加量', priced: true }
]);

function defaultForm() {
  return { name: '', priceYuan: '', imageUrl: '', detailImageUrls: [], category: 'birthday', desc: '', isRecommend: false, specConfig: {
    size: [{ name: '标准', priceYuan: '0' }], filling: [{ name: '无夹心', priceYuan: '' }], card: [{ name: '不需要', priceYuan: '' }],
    candle: [{ name: '不需要', priceYuan: '' }], mention: [{ name: '不需要', priceYuan: '' }], packaging: [{ name: '标准包装', priceYuan: '0' }], cream: [{ name: '标准', priceYuan: '0' }]
  } };
}
function yuanToCents(value) { const text = String(value).trim(); if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null; const cents = Math.round(Number(text) * 100); return Number.isSafeInteger(cents) ? cents : null; }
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
  Object.assign(form, { name: product.name, priceYuan, imageUrl: product.imageUrl, detailImageUrls: product.detailImageUrls || [], category: product.category, desc: product.desc || '', isRecommend: product.isRecommend === true });
  const storedSpecConfig = product.specConfig && typeof product.specConfig === 'object' ? product.specConfig : {};
  SECTIONS.forEach(section => {
    const options = Array.isArray(storedSpecConfig[section.key]) ? storedSpecConfig[section.key] : [];
    form.specConfig[section.key] = options.map(option => section.priced
      ? { name: option && option.name || '', priceYuan: optionPriceYuan(option) }
      : { name: option, priceYuan: '' });
  });
  return form;
}
function toProduct(form) {
  const priceCents = yuanToCents(form.priceYuan);
  if (priceCents === null) throw new Error('请输入有效的基础价格（最多两位小数）');
  if (!form.imageUrl) throw new Error('请上传一张商品主图');
  const specConfig = {};
  SECTIONS.forEach(section => {
    const options = form.specConfig[section.key] || [];
    if (!options.length) throw new Error(`${section.label}至少需要一个选项`);
    specConfig[section.key] = options.map(option => {
      const name = String(option.name || '').trim();
      if (!name) throw new Error(`${section.label}存在空选项`);
      if (!section.priced) return name;
      const priceDeltaCents = yuanToCents(option.priceYuan);
      if (priceDeltaCents === null) throw new Error(`${section.label}加价无效`);
      return { name, priceDeltaCents };
    });
  });
  return { name: form.name, priceCents, imageUrl: form.imageUrl, detailImageUrls: form.detailImageUrls, category: form.category, desc: form.desc, isRecommend: form.isRecommend, specConfig };
}

Page({
  data: { capabilityState: 'idle', capabilityError: '', authorized: false, goodsId: '', version: 0, loadState: 'idle', loadError: '', submitting: false, submitError: '', uploading: false, dirty: false, form: defaultForm(), sections: SECTIONS },
  onLoad(options) { this._active = true; this._skipFirstShow = true; this._sequence = 0; this._capabilitySequence = 0; this.setData({ goodsId: safeDecode((options && options.id) || '') }); this.checkCapabilities(); },
  onShow() { this._active = true; if (this._skipFirstShow) { this._skipFirstShow = false; return; } this.checkCapabilities(); },
  onHide() { this.deactivate(); },
  onUnload() { this.deactivate(); },
  deactivate() {
    this._active = false;
    this._sequence += 1;
    this._capabilitySequence += 1;
    this.setData({ capabilityState: 'idle', capabilityError: '', authorized: false, version: 0, loadState: 'idle', loadError: '', submitting: false, submitError: '', uploading: false, dirty: false, form: defaultForm() });
  },
  checkCapabilities() {
    const sequence = ++this._capabilitySequence;
    this._sequence += 1;
    this.setData({ capabilityState: 'loading', capabilityError: '', authorized: false, version: 0, loadState: 'idle', loadError: '', submitting: false, submitError: '', uploading: false, dirty: false, form: defaultForm() });
    return staffService.getCapabilities().then(capability => {
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (!capability.canUseStaffWorkbench || capability.role !== 'admin') return this.revokeAndExit('运营工作台已不可用');
      this.setData({ capabilityState: 'success', authorized: true });
      if (this.data.goodsId) return this.loadProduct();
      this.setData({ loadState: 'success' });
    }).catch(error => {
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (staffService.isAccessError(error) || catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({ capabilityState: 'error', capabilityError: error.message || '权限校验失败' });
    });
  },
  revokeAndExit(message) {
    this._sequence += 1;
    this._capabilitySequence += 1;
    this.setData({ authorized: false, version: 0, loadState: 'idle', loadError: '', submitting: false, submitError: '', uploading: false, dirty: false, form: defaultForm() });
    wx.showToast({ title: message || '无法访问商品管理', icon: 'none' });
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
  },
  loadProduct() {
    if (!this.data.authorized || !this.data.goodsId) return Promise.resolve();
    const sequence = ++this._sequence;
    this.setData({ loadState: 'loading', loadError: '', submitError: '' });
    return catalog.get(this.data.goodsId).then(result => {
      if (!this._active || sequence !== this._sequence) return;
      this.setData({ loadState: 'success', version: result.product.version, form: toForm(result.product), dirty: false });
    }).catch(error => {
      if (!this._active || sequence !== this._sequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({ loadState: 'error', loadError: error && error.message || '商品加载失败' });
    });
  },
  onRetry() { this._active = true; this.checkCapabilities(); },
  onRetryProduct() { if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload(); this.loadProduct(); },
  markDirty(patch) { if (this.data.submitting) return; this.setData({ ...patch, dirty: true }); if (wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({ message: '商品尚未保存，确认离开吗？' }); },
  onFieldInput(e) { this.markDirty({ [`form.${e.currentTarget.dataset.field}`]: e.detail.value }); },
  onRecommendChange(e) { this.markDirty({ 'form.isRecommend': e.detail.value }); },
  onSpecInput(e) { const { key, index, field } = e.currentTarget.dataset; this.markDirty({ [`form.specConfig.${key}[${index}].${field}`]: e.detail.value }); },
  onAddOption(e) { const key = e.currentTarget.dataset.key; const section = SECTIONS.find(item => item.key === key); const options = [...this.data.form.specConfig[key], { name: '', priceYuan: section.priced ? '0' : '' }]; this.markDirty({ [`form.specConfig.${key}`]: options }); },
  onRemoveOption(e) { const { key, index } = e.currentTarget.dataset; const options = this.data.form.specConfig[key].filter((_, position) => position !== Number(index)); if (!options.length) return wx.showToast({ title: '每组至少保留一个选项', icon: 'none' }); this.markDirty({ [`form.specConfig.${key}`]: options }); },
  chooseImage(e) {
    if (this.data.uploading || this.data.submitting) return;
    const slot = e.currentTarget.dataset.slot;
    wx.chooseMedia({ count: 1, mediaType: ['image'], sizeType: ['compressed'], success: result => { const file = result.tempFiles && result.tempFiles[0]; if (!file || file.size > 10 * 1024 * 1024 || !/\.(jpe?g|png|webp)$/i.test(file.tempFilePath)) return wx.showToast({ title: '请选择 10MB 内的 JPG、PNG 或 WebP 图片', icon: 'none' }); this.uploadImage(file.tempFilePath, slot); } });
  },
  uploadImage(filePath, slot) {
    const sequence = this._sequence;
    const extension = (/\.([a-z0-9]+)$/i.exec(filePath) || [null, 'jpg'])[1].toLowerCase();
    const cloudPath = `product-images/${new Date().toISOString().slice(0, 10)}/${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
    this.setData({ uploading: true });
    return wx.cloud.uploadFile({ cloudPath, filePath }).then(result => {
      if (!this._active || sequence !== this._sequence) return;
      if (!result || typeof result.fileID !== 'string' || !result.fileID) throw new Error('missing file id');
      if (slot === 'main') this.markDirty({ 'form.imageUrl': result.fileID });
      else this.markDirty({ 'form.detailImageUrls': [...this.data.form.detailImageUrls, result.fileID].slice(0, 2) });
    }).catch(() => { if (this._active && sequence === this._sequence) wx.showToast({ title: '图片上传失败', icon: 'none' }); })
      .then(() => { if (this._active && sequence === this._sequence) this.setData({ uploading: false }); });
  },
  onRemoveImage(e) { const slot = e.currentTarget.dataset.slot; if (slot === 'main') this.markDirty({ 'form.imageUrl': '' }); else { const index = Number(e.currentTarget.dataset.index); this.markDirty({ 'form.detailImageUrls': this.data.form.detailImageUrls.filter((_, i) => i !== index) }); } },
  onSubmit() {
    if (!this.data.authorized || this.data.loadState !== 'success' || this.data.submitting || this.data.uploading) return;
    let product; try { product = toProduct(this.data.form); } catch (error) { wx.showToast({ title: error.message, icon: 'none' }); return; }
    this.setData({ submitting: true, submitError: '' });
    const sequence = this._sequence;
    const operation = this.data.goodsId ? catalog.update(this.data.goodsId, this.data.version, product) : catalog.create(product);
    return operation.then(result => { if (!this._active || sequence !== this._sequence) return; this.setData({ submitting: false, dirty: false, version: result.version, goodsId: result.goodsId }); if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload(); wx.showToast({ title: '保存成功', icon: 'success' }); setTimeout(() => { if (this._active && sequence === this._sequence) wx.navigateBack({ delta: 1 }); }, 500); }).catch(error => {
      if (!this._active || sequence !== this._sequence) return;
      this.setData({ submitting: false });
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      const message = error && error.message || '保存失败';
      this.setData({ submitError: message });
      wx.showToast({ title: message, icon: 'none' });
    });
  }
});

module.exports = { SECTIONS, defaultForm, toForm, toProduct, yuanToCents };
