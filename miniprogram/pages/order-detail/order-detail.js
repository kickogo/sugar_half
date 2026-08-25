const STATUS_TEXT = { PENDING_PAY: '待支付', PAID: '已支付', BAKING: '制作中', READY_FOR_PICKUP: '待自提', SHIPPING: '配送中', FINISHED: '已完成', CANCELLED: '已取消', REFUND_REQUESTED: '退款申请中' };

function eventId(action) { return `${action}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`; }
function formatTime(value) { return value ? new Date(value).toLocaleString('zh-CN') : '' }

Page({
  data: { orderId: '', loading: true, operating: false, error: '', order: null, notifications: [] },
  onLoad(options) { this.setData({ orderId: decodeURIComponent(options.id || '') }); this.loadDetail(); },
  onShow() { if (this.data.orderId && !this.data.loading) this.loadDetail(); },
  loadDetail() {
    if (!this.data.orderId) return this.setData({ loading: false, error: '订单标识缺失' });
    this.setData({ loading: true, error: '' });
    wx.cloud.callFunction({ name: 'orderService', data: { action: 'detail', orderId: this.data.orderId } }).then(res => {
      const result = res && res.result;
      if (!result || !result.success) throw new Error(result && result.errMsg || '订单详情加载失败');
      const order = result.data.order;
      const statusHistory = (order.statusHistory || []).map(item => ({
        ...item,
        statusText: STATUS_TEXT[item.to] || item.to,
        timeText: formatTime(item.at)
      }));
      this.setData({ loading: false, order: { ...order, statusHistory, statusText: STATUS_TEXT[order.status] || order.status, totalText: (Number(order.totalPriceCents || 0) / 100).toFixed(2), createdText: formatTime(order.createdAt), canPay: (order.allowedActions || []).includes('pay'), canCancel: (order.allowedActions || []).includes('cancel'), canRefund: (order.allowedActions || []).includes('requestRefund') }, notifications: (result.data.notifications || []).map(item => ({ ...item, timeText: formatTime(item.createdAt), statusText: STATUS_TEXT[item.to] || item.to })) });
    }).catch(error => this.setData({ loading: false, error: error.message || '订单详情加载失败' }));
  },
  operate(event) {
    if (this.data.operating) return;
    const orderAction = event.currentTarget.dataset.action;
    const key = `${this.data.orderId}:${orderAction}`;
    const events = this._operationEvents || (this._operationEvents = {});
    events[key] = events[key] || eventId(orderAction);
    this.setData({ operating: true });
    wx.cloud.callFunction({ name: 'orderService', data: { action: 'operate', orderId: this.data.orderId, orderAction, eventId: events[key] } }).then(res => {
      const result = res && res.result;
      if (!result || !result.success) throw new Error(result && result.errMsg || '订单操作失败');
      delete events[key];
      this.setData({ operating: false });
      this.loadDetail();
    }).catch(error => { this.setData({ operating: false }); wx.showToast({ title: error.message || '订单操作失败', icon: 'none' }); });
  }
});
