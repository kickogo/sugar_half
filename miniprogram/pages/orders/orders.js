const STATUS_TEXT = {
  PENDING_PAY: '待支付', PAID: '已支付', BAKING: '制作中', READY_FOR_PICKUP: '待自提',
  SHIPPING: '配送中', FINISHED: '已完成', CANCELLED: '已取消', REFUND_REQUESTED: '退款申请中'
};
const REFUND_TEXT = { REQUESTED: '退款待审核', PROCESSING: '退款处理中', SUCCEEDED: '已退款', FAILED: '退款待处理', REJECTED: '退款未通过' };

function formatOrder(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  return {
    ...order,
    items,
    itemSummary: items.length ? `${items[0].name || '商品'}${items.length > 1 ? '等商品' : ''}` : '历史订单商品',
    statusText: STATUS_TEXT[order.status] || order.status,
    refundText: REFUND_TEXT[order.refundStatus] || '',
    fulfillmentText: order.fulfillmentType === 'DELIVERY' ? '配送' : '自提',
    totalText: (Number(order.totalPriceCents || 0) / 100).toFixed(2),
    createdText: order.createdAt ? new Date(order.createdAt).toLocaleString('zh-CN') : '时间未记录'
  };
}

Page({
  data: { loading: true, loadingMore: false, error: '', orders: [], cursor: null, hasMore: true },
  onShow() { this._pageActive = true; this.loadOrders(true); },
  onHide() { this._pageActive = false; this._ordersLoadSequence = (this._ordersLoadSequence || 0) + 1; this.setData({ loadingMore: false }); },
  onUnload() { this.onHide(); },
  onReachBottom() { if (this.data.hasMore) this.loadOrders(false); },
  loadOrders(reset = true) {
    if (this._pageActive === false || (!reset && (this.data.loadingMore || !this.data.hasMore))) return;
    const loadSequence = (this._ordersLoadSequence || 0) + 1;
    this._ordersLoadSequence = loadSequence;
    this.setData(reset ? { loading: true, error: '', orders: [], cursor: null, hasMore: true } : { loadingMore: true });
    wx.cloud.callFunction({ name: 'orderService', data: { action: 'list', cursor: reset ? null : this.data.cursor, pageSize: 10 } }).then(res => {
      if (this._pageActive === false || loadSequence !== this._ordersLoadSequence) return;
      const result = res && res.result;
      if (!result || !result.success) throw new Error(result && result.errMsg || '订单加载失败');
      const page = (result.data.orders || []).map(formatOrder);
      this.setData({
        loading: false, loadingMore: false,
        orders: reset ? page : this.data.orders.concat(page),
        cursor: result.data.nextCursor || null,
        hasMore: Boolean(result.data.hasMore)
      });
    }).catch(error => {
      if (this._pageActive !== false && loadSequence === this._ordersLoadSequence) {
        this.setData({ loading: false, loadingMore: false, error: error.message || '订单加载失败' });
      }
    });
  },
  openDetail(event) { wx.navigateTo({ url: `/pages/order-detail/order-detail?id=${encodeURIComponent(event.currentTarget.dataset.id)}` }); }
});
