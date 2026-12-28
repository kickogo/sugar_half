'use strict';

const orderService = require('../../services/orders');
const { formatOrder } = require('../../utils/order-view');

const REFUND_TEXT = {
  REQUESTED: '退款待审核', PROCESSING: '退款处理中', SUCCEEDED: '已退款',
  FAILED: '退款待处理', REJECTED: '退款未通过'
};

const filters = [
  { key: 'active', name: '当前订单' },
  { key: 'history', name: '历史订单' },
  { key: 'all', name: '全部订单' },
  { key: 'done', name: '已完成' },
  { key: 'refund', name: '售后' }
];

function card(order) {
  const view = formatOrder(order);
  return {
    _id: order._id, status: order.status, legacy: Boolean(order.legacy),
    statusText: view.statusText, fulfillmentText: view.fulfillmentText,
    query: [order._id, view.statusText, view.fulfillmentText, view.createdText, ...view.items.map(item => item.name)].join(' ').toLowerCase(),
    itemSummary: view.itemSummary, cover: view.cover, countText: view.countText,
    totalText: view.totalText, createdText: view.createdText,
    slot: order.scheduleSlot && order.scheduleSlot.label || '',
    refundStatus: order.refundStatus || (order.status === 'REFUND_REQUESTED' ? 'REQUESTED' : 'NONE'),
    refundText: REFUND_TEXT[order.refundStatus] || (order.status === 'REFUND_REQUESTED' ? '退款待审核' : '')
  };
}

function visible(orders, filter, keyword) {
  const term = keyword.trim().toLowerCase();
  if (term) orders = orders.filter(order => order.query.includes(term));
  if (filter === 'done') return orders.filter(order => order.status === 'FINISHED');
  if (filter === 'refund') return orders.filter(order => order.refundStatus !== 'NONE');
  if (filter === 'active' || filter === 'history') return orders.filter(order => (
    ['PENDING_PAY', 'PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'REFUND_REQUESTED'].includes(order.status) &&
    order.refundStatus !== 'SUCCEEDED') === (filter === 'active'));
  return orders;
}

Page({
  data: {
    filters, filter: 'active', keyword: '', filtering: false, loading: true, loadingMore: false, error: '',
    orders: [], visibleOrders: [], cursor: null, hasMore: true
  },
  onShow() {
    this._pageActive = true;
    this._opening = false;
    if (this.data.filtering) this.setData({ filtering: false });
    return this.loadOrders(true);
  },
  onHide() {
    this._pageActive = false;
    this._request = null;
  },
  onUnload() { this.onHide(); },
  onReachBottom() { if (!this.data.error) return this.loadOrders(false); },
  onLoadMore() { return this.loadOrders(false); },
  onRetry() { return this.loadOrders(!this.data.orders.length); },
  onSearch(event) {
    const keyword = String(event.detail.value || '');
    this.setData({ keyword, visibleOrders: visible(this.data.orders, this.data.filter, keyword) });
  },
  onClear() {
    this.setData({ keyword: '', visibleOrders: visible(this.data.orders, this.data.filter, '') });
  },
  onToggleFilters() { this.setData({ filtering: !this.data.filtering }); },
  onFilter(event) {
    const filter = event.currentTarget.dataset.filter;
    if (!filters.some(item => item.key === filter)) return;
    this.setData({ filter, filtering: false, visibleOrders: visible(this.data.orders, filter, this.data.keyword) });
  },
  async loadOrders(reset = true) {
    if (!this._pageActive || this._request || (!reset && !this.data.hasMore)) return;
    const request = this._request = {};
    const cursor = reset ? null : this.data.cursor;
    this.setData(reset
      ? { loading: true, loadingMore: false, error: '', orders: [], visibleOrders: [], cursor: null, hasMore: true }
      : { loadingMore: true, error: '' });
    try {
      const response = await orderService.list(cursor);
      if (request !== this._request) return;
      const result = response && response.result;
      const data = result && result.success === true && result.data;
      if (!data || !Array.isArray(data.orders) || data.orders.some(row => !row || typeof row._id !== 'string' || !row._id)) {
        throw new Error('订单加载失败');
      }
      if (data.hasMore && (!data.nextCursor || data.nextCursor === cursor)) throw new Error('订单分页异常');
      const merged = new Map(this.data.orders.map(row => [row._id, row]));
      for (const row of data.orders) merged.set(row._id, card(row));
      const orders = [...merged.values()];
      this.setData({
        orders, visibleOrders: visible(orders, this.data.filter, this.data.keyword),
        cursor: data.nextCursor || null, hasMore: data.hasMore === true
      });
    } catch (_) {
      if (request === this._request) this.setData({ error: reset ? '订单加载失败' : '更多订单加载失败' });
    } finally {
      if (request === this._request) {
        this._request = null;
        this.setData({ loading: false, loadingMore: false });
      }
    }
  },
  openDetail(event) {
    const id = event.currentTarget.dataset.id;
    if (this._opening || !this.data.visibleOrders.some(order => order._id === id)) return;
    this._opening = true;
    wx.navigateTo({
      url: '/pages/order-detail/order-detail?id=' + encodeURIComponent(id),
      fail: () => {
        this._opening = false;
        wx.showToast({ title: '订单详情打开失败，请重试', icon: 'none' });
      }
    });
  },
  onBrowseGoods() { wx.switchTab({ url: '/pages/goods/goods' }); }
});
