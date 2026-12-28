'use strict';

const staffService = require('../../services/staff');
const catalog = require('../../services/catalog-admin');

function formatProduct(item) {
  return {
    goodsId: item.goodsId, version: item.version, status: item.status,
    name: item.name || '未命名商品', imageUrl: item.imageUrl || '', category: item.category || '未分类',
    priceText: Number.isSafeInteger(item.priceCents) && item.priceCents >= 0
      ? '¥' + (item.priceCents / 100).toFixed(2) : '价格待修正',
    statusText: item.status === 1 ? '已上架' : '已下架'
  };
}

function emptyList(listState) {
  return {
    listState, listError: '', loadMoreError: '', items: [], cursor: null, hasMore: false,
    loadingMore: false, operatingId: ''
  };
}

Page({
  data: {
    capabilityState: 'idle', capabilityError: '', authorized: false,
    queryKeyword: '', keyword: '', statusFilter: '',
    filters: [{ value: '', label: '全部' }, { value: '1', label: '已上架' }, { value: '0', label: '已下架' }],
    ...emptyList('idle')
  },

  onLoad() {
    this._active = true;
    this._skipFirstShow = true;
    this._capabilitySequence = 0;
    this._listSequence = 0;
    this._statusSequence = 0;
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
    this.clearProtected({ capabilityState: 'idle', capabilityError: '' });
  },

  clearProtected(extra) {
    this._listSequence += 1;
    this._statusSequence += 1;
    this._prompt = null;
    this.setData({ authorized: false, ...emptyList('idle'), ...extra });
  },

  async checkCapabilities() {
    if (!this._active) return;
    const sequence = ++this._capabilitySequence;
    this.clearProtected({ capabilityState: 'loading', capabilityError: '' });
    try {
      const capability = await staffService.getCapabilities();
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (!capability.canUseStaffWorkbench || !['admin', 'super_admin'].includes(capability.role)) return this.revokeAndExit('运营工作台已不可用');
      this.setData({ capabilityState: 'success', authorized: true });
      return this.loadProducts(true);
    } catch (error) {
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      this.clearProtected({ capabilityState: 'error', capabilityError: error.message || '权限校验失败' });
    }
  },

  revokeAndExit(message) {
    this.clearProtected({ capabilityState: 'error', capabilityError: message || '无法访问商品管理' });
    wx.showToast({ title: this.data.capabilityError, icon: 'none' });
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
  },

  canOperate() {
    return this._active && this.data.authorized && !this.data.operatingId && !this._prompt;
  },

  async loadProducts(reset = false) {
    if (!this.canOperate()) return;
    const { loadingMore, hasMore, cursor, statusFilter, queryKeyword } = this.data;
    if (!reset && (loadingMore || !hasMore || !cursor)) return;
    const sequence = ++this._listSequence;
    this.setData(reset ? emptyList('loading') : { loadingMore: true, loadMoreError: '' });
    const status = statusFilter === '' ? undefined : Number(statusFilter);
    try {
      const result = await catalog.list({ keyword: queryKeyword, status, cursor: reset ? null : cursor });
      if (!this._active || !this.data.authorized || sequence !== this._listSequence) return;
      const items = [...this.data.items];
      const seen = new Set(items.map(item => item.goodsId));
      for (const row of result.items) {
        if (seen.has(row.goodsId)) continue;
        seen.add(row.goodsId);
        items.push(formatProduct(row));
      }
      const next = result.hasMore && result.nextCursor && (reset || result.nextCursor !== cursor) ? result.nextCursor : null;
      this.setData({
        items, listState: items.length ? 'success' : 'empty',
        cursor: next, hasMore: Boolean(next), loadingMore: false
      });
    } catch (error) {
      if (!this._active || sequence !== this._listSequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      if (!reset && error.code === 'INVALID_CURSOR') return this.loadProducts(true);
      const message = error.message || '商品加载失败';
      if (reset) this.setData({ listState: 'error', listError: message });
      else this.setData({ loadingMore: false, loadMoreError: message });
    }
  },

  onKeywordInput(e) { this.setData({ keyword: e.detail.value }); },

  onSearch() {
    if (!this.canOperate()) return;
    this.setData({ queryKeyword: this.data.keyword.trim() });
    return this.loadProducts(true);
  },

  onClearFilters() {
    if (!this.canOperate()) return;
    this.setData({ keyword: '', queryKeyword: '', statusFilter: '' });
    return this.loadProducts(true);
  },

  onFilterTap(e) {
    if (!this.canOperate()) return;
    const value = String(e.currentTarget.dataset.value);
    if (value === this.data.statusFilter || !this.data.filters.some(item => item.value === value)) return;
    this.setData({ statusFilter: value });
    return this.loadProducts(true);
  },

  onReachBottom() { if (!this.data.loadMoreError) return this.loadProducts(); },
  onRetry() { return this.checkCapabilities(); },
  onRetryList() { return this.loadProducts(true); },
  onRetryMore() { return this.loadProducts(); },

  onNewProduct() {
    if (this.canOperate()) wx.navigateTo({ url: '/pages/product-edit/product-edit' });
  },

  onEditProduct(e) {
    const id = e.currentTarget.dataset.id;
    if (!this.canOperate() || !this.data.items.some(row => row.goodsId === id)) return;
    wx.navigateTo({ url: '/pages/product-edit/product-edit?id=' + encodeURIComponent(id) });
  },

  onToggleStatus(e) {
    if (!this.canOperate() || this.data.loadingMore) return;
    const item = this.data.items.find(row => row.goodsId === e.currentTarget.dataset.id);
    if (!item) return;
    const nextStatus = item.status === 1 ? 0 : 1;
    const prompt = this._prompt = {};
    wx.showModal({
      title: nextStatus ? '确认上架' : '确认下架',
      content: '「' + item.name + '」' + (nextStatus ? '上架后顾客即可查看和购买。' : '下架后顾客将无法查看该商品。'),
      confirmText: nextStatus ? '上架' : '下架',
      confirmColor: '#ad304c',
      success: result => {
        if (this._prompt !== prompt) return;
        this._prompt = null;
        if (result.confirm) return this.submitStatus(item, nextStatus);
      },
      fail: () => {
        if (this._prompt !== prompt) return;
        this._prompt = null;
        wx.showToast({ title: '确认框打开失败，请重试', icon: 'none' });
      }
    });
  },

  async submitStatus(item, status) {
    if (!this.canOperate() || !this.data.items.some(row => row.goodsId === item.goodsId && row.version === item.version && row.status === item.status)) return;
    const sequence = ++this._statusSequence;
    this.setData({ operatingId: item.goodsId });
    try {
      const result = await catalog.setStatus(item.goodsId, item.version, status);
      if (!this._active || !this.data.authorized || sequence !== this._statusSequence) return;
      const shouldRemain = this.data.statusFilter === '' || Number(this.data.statusFilter) === result.status;
      const items = shouldRemain
        ? this.data.items.map(row => row.goodsId === item.goodsId ? { ...row, status: result.status, version: result.version, statusText: result.status === 1 ? '已上架' : '已下架' } : row)
        : this.data.items.filter(row => row.goodsId !== item.goodsId);
      this.setData({ items, listState: items.length ? 'success' : 'empty', operatingId: '' });
      wx.showToast({ title: status ? '已上架' : '已下架', icon: 'success' });
      if (!items.length && this.data.hasMore) return this.loadProducts(true);
    } catch (error) {
      if (!this._active || sequence !== this._statusSequence) return;
      this.setData({ operatingId: '' });
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      wx.showToast({ title: error.message || '操作失败', icon: 'none' });
      if (error.code === 'VERSION_CONFLICT') return this.loadProducts(true);
    }
  }
});

module.exports = { formatProduct };
