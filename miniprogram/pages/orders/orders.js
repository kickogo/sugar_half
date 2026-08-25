const STATUS_TEXT = {
  PENDING_PAY: '待支付', PAID: '已支付', BAKING: '制作中', READY_FOR_PICKUP: '待自提',
  SHIPPING: '配送中', FINISHED: '已完成', CANCELLED: '已取消', REFUND_REQUESTED: '退款申请中'
};

function formatOrder(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  return {
    ...order,
    items,
    itemSummary: items.length ? `${items[0].name || '商品'}${items.length > 1 ? '等商品' : ''}` : '历史订单商品',
    statusText: STATUS_TEXT[order.status] || order.status,
    fulfillmentText: order.fulfillmentType === 'DELIVERY' ? '配送' : '自提',
    totalText: (Number(order.totalPriceCents || 0) / 100).toFixed(2),
    createdText: order.createdAt ? new Date(order.createdAt).toLocaleString('zh-CN') : '时间未记录'
  };
}

Page({
  data: { loading: true, loadingMore: false, error: '', orders: [], cursor: null, hasMore: true },
  onShow() { this.loadOrders(true); },
  onReachBottom() { if (this.data.hasMore) this.loadOrders(false); },
  loadOrders(reset = true) {
    if (this.data.loadingMore || (!reset && !this.data.hasMore)) return;
    this.setData(reset ? { loading: true, error: '', orders: [], cursor: null, hasMore: true } : { loadingMore: true });
    wx.cloud.callFunction({ name: 'orderService', data: { action: 'list', cursor: reset ? null : this.data.cursor, pageSize: 10 } }).then(res => {
      const result = res && res.result;
      if (!result || !result.success) throw new Error(result && result.errMsg || '订单加载失败');
      const page = (result.data.orders || []).map(formatOrder);
      this.setData({
        loading: false, loadingMore: false,
        orders: reset ? page : this.data.orders.concat(page),
        cursor: result.data.nextCursor || null,
        hasMore: Boolean(result.data.hasMore)
      });
    }).catch(error => this.setData({ loading: false, loadingMore: false, error: error.message || '订单加载失败' }));
  },
  openDetail(event) { wx.navigateTo({ url: `/pages/order-detail/order-detail?id=${encodeURIComponent(event.currentTarget.dataset.id)}` }); }
});
