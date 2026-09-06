'use strict';

const staffService = require('../../services/staff');
const catalog = require('../../services/catalog-admin');

function formatProduct(item) {
  return { ...item, priceText: Number.isSafeInteger(item.priceCents) ? (item.priceCents / 100).toFixed(2) : '--', statusText: item.status === 1 ? '已上架' : '已下架' };
}

Page({
  data: {
    capabilityState: 'idle', capabilityError: '', authorized: false,
    queryKeyword: '',
    keyword: '', statusFilter: '', filters: [{ value: '', label: '全部' }, { value: '1', label: '已上架' }, { value: '0', label: '已下架' }],
    listState: 'idle', listError: '', loadMoreError: '', items: [], cursor: null, hasMore: true, loadingMore: false, operatingId: ''
  },
  onLoad() { this._active = true; this._skipFirstShow = true; this._capabilitySequence = 0; this._listSequence = 0; this._statusSequence = 0; this.checkCapabilities(); },
  onShow() { this._active = true; if (this._skipFirstShow) { this._skipFirstShow = false; return; } this.checkCapabilities(); },
  onHide() { this.deactivate(); },
  onUnload() { this.deactivate(); },
  deactivate() { this._active = false; this._capabilitySequence += 1; this.clearProtected({ capabilityState: 'idle', capabilityError: '' }); },
  clearProtected(extra = {}) {
    this._listSequence += 1;
    this._statusSequence += 1;
    this.setData({ authorized: false, listState: 'idle', listError: '', loadMoreError: '', items: [], cursor: null, hasMore: true, loadingMore: false, operatingId: '', ...extra });
  },
  checkCapabilities() {
    const sequence = ++this._capabilitySequence;
    this.clearProtected({ capabilityState: 'loading', capabilityError: '' });
    return staffService.getCapabilities().then(capability => {
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (!capability.canUseStaffWorkbench || capability.role !== 'admin') return this.revokeAndExit('运营工作台已不可用');
      this.setData({ capabilityState: 'success', authorized: true });
      return this.loadProducts(true);
    }).catch(error => {
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (staffService.isAccessError(error) || catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      this.clearProtected({ capabilityState: 'error', capabilityError: error.message || '权限校验失败' });
    });
  },
  revokeAndExit(message) {
    this.clearProtected({ capabilityState: 'error', capabilityError: message || '' });
    wx.showToast({ title: message || '无法访问商品管理', icon: 'none' });
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
  },
  loadProducts(reset = false) {
    if (!this.data.authorized || (!reset && (this.data.loadingMore || !this.data.hasMore))) return Promise.resolve();
    const sequence = ++this._listSequence;
    if (reset) { this._statusSequence += 1; this.setData({ listState: 'loading', listError: '', loadMoreError: '', items: [], cursor: null, hasMore: true, loadingMore: false, operatingId: '' }); }
    else this.setData({ loadingMore: true, loadMoreError: '' });
    const status = this.data.statusFilter === '' ? undefined : Number(this.data.statusFilter);
    return catalog.list({ keyword: this.data.queryKeyword, status, cursor: reset ? null : this.data.cursor }).then(result => {
      if (!this._active || !this.data.authorized || sequence !== this._listSequence) return;
      const incoming = (result.items || []).map(formatProduct);
      const items = reset ? incoming : [...this.data.items, ...incoming.filter(item => !this.data.items.some(old => old.goodsId === item.goodsId))];
      this.setData({ items, listState: items.length ? 'success' : 'empty', cursor: result.nextCursor, hasMore: Boolean(result.hasMore && result.nextCursor), loadingMore: false });
    }).catch(error => {
      if (!this._active || sequence !== this._listSequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      const message = error && error.message || '商品加载失败';
      if (reset) this.setData({ listState: 'error', listError: message, items: [], loadingMore: false });
      else this.setData({ loadingMore: false, loadMoreError: message });
    });
  },
  onKeywordInput(e) { this.setData({ keyword: e.detail.value }); },
  onSearch() {
    if (this.data.operatingId) return;
    this.setData({ queryKeyword: this.data.keyword.trim() });
    this.loadProducts(true);
  },
  onFilterTap(e) { if (this.data.operatingId) return; const value = e.currentTarget.dataset.value === undefined ? '' : String(e.currentTarget.dataset.value); if (value === this.data.statusFilter) return; this.setData({ statusFilter: value }); this.loadProducts(true); },
  onReachBottom() { this.loadProducts(false); },
  onRetry() { this._active = true; this.checkCapabilities(); },
  onRetryList() { this.loadProducts(true); },
  onRetryMore() { this.loadProducts(false); },
  onNewProduct() { if (this.data.authorized) wx.navigateTo({ url: '/pages/product-edit/product-edit' }); },
  onEditProduct(e) { if (this.data.authorized) wx.navigateTo({ url: `/pages/product-edit/product-edit?id=${encodeURIComponent(e.currentTarget.dataset.id)}` }); },
  onToggleStatus(e) {
    if (!this.data.authorized || this.data.operatingId) return;
    const item = this.data.items.find(row => row.goodsId === e.currentTarget.dataset.id);
    if (!item) return;
    const nextStatus = item.status === 1 ? 0 : 1;
    wx.showModal({ title: nextStatus ? '确认上架' : '确认下架', content: nextStatus ? '上架后顾客即可查看和购买。' : '下架后顾客将无法查看该商品。', success: result => { if (result.confirm) this.submitStatus(item, nextStatus); } });
  },
  submitStatus(item, status) {
    const sequence = ++this._statusSequence;
    this.setData({ operatingId: item.goodsId });
    return catalog.setStatus(item.goodsId, item.version, status).then(result => {
      if (!this._active || !this.data.authorized || sequence !== this._statusSequence) return;
      const shouldRemain = this.data.statusFilter === '' || Number(this.data.statusFilter) === result.status;
      const items = shouldRemain
        ? this.data.items.map(row => row.goodsId === item.goodsId ? formatProduct({ ...row, status: result.status, version: result.version }) : row)
        : this.data.items.filter(row => row.goodsId !== item.goodsId);
      this.setData({ items, listState: items.length ? 'success' : 'empty', operatingId: '' });
      wx.showToast({ title: status ? '已上架' : '已下架', icon: 'success' });
    }).catch(error => {
      if (!this._active || sequence !== this._statusSequence) return;
      this.setData({ operatingId: '' });
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      wx.showToast({ title: error.message, icon: 'none' });
      if (error.code === 'VERSION_CONFLICT') this.loadProducts(true);
    });
  }
});

module.exports = { formatProduct };
