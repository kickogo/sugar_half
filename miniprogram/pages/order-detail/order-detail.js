const payment = require('../../services/payment');

const STATUS_TEXT = { PENDING_PAY: '待支付', PAID: '已支付', BAKING: '制作中', READY_FOR_PICKUP: '待自提', SHIPPING: '配送中', FINISHED: '已完成', CANCELLED: '已取消', REFUND_REQUESTED: '退款申请中' };

function eventId(action) { return `${action}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`; }
function formatTime(value) { return value ? new Date(value).toLocaleString('zh-CN') : '' }

Page({
  data: { orderId: '', loading: true, operating: false, paymentRequestId: '', error: '', order: null, notifications: [] },
  onLoad(options) { this._pageActive = true; this.setData({ orderId: decodeURIComponent(options.id || '') }); this.loadDetail(); },
  onShow() { this._pageActive = true; if (this.data.orderId && !this._detailLoadPending) { this.setData({ operating: false }); this.loadDetail(); } },
  onHide() { this._pageActive = false; this._detailLoadPending = false; this._detailLoadSequence = (this._detailLoadSequence || 0) + 1; this._paymentSequence = (this._paymentSequence || 0) + 1; this._operationSequence = (this._operationSequence || 0) + 1; },
  onUnload() { this.onHide(); },
  loadDetail() {
    if (!this._pageActive) return;
    if (!this.data.orderId) return this.setData({ loading: false, error: '订单标识缺失' });
    if (this._detailLoadPending) return;
    this._detailLoadPending = true;
    const loadSequence = (this._detailLoadSequence || 0) + 1;
    this._detailLoadSequence = loadSequence;
    this.setData({ loading: true, error: '' });
    wx.cloud.callFunction({ name: 'orderService', data: { action: 'detail', orderId: this.data.orderId } }).then(res => {
      if (!this._pageActive || loadSequence !== this._detailLoadSequence) return;
      this._detailLoadPending = false;
      const result = res && res.result;
      if (!result || !result.success) throw new Error(result && result.errMsg || '订单详情加载失败');
      const order = result.data.order;
      const paymentAvailable = Boolean(result.data.capabilities && result.data.capabilities.paymentAvailable);
      const statusHistory = (order.statusHistory || []).map(item => ({
        ...item,
        statusText: STATUS_TEXT[item.to] || item.to,
        timeText: formatTime(item.at)
      }));
      this.setData({ loading: false, order: { ...order, statusHistory, statusText: STATUS_TEXT[order.status] || order.status, totalText: (Number(order.totalPriceCents || 0) / 100).toFixed(2), createdText: formatTime(order.createdAt), canPay: paymentAvailable && (order.allowedActions || []).includes('startPayment'), canCancel: (order.allowedActions || []).includes('cancel'), canRefund: (order.allowedActions || []).includes('requestRefund') }, notifications: (result.data.notifications || []).map(item => ({ ...item, timeText: formatTime(item.createdAt), statusText: STATUS_TEXT[item.to] || item.to })) });
    }).catch(error => {
      if (this._pageActive && loadSequence === this._detailLoadSequence) {
        this._detailLoadPending = false;
        this.setData({ loading: false, error: error.message || '订单详情加载失败' });
      }
    });
  },
  pay() {
    if (this.data.operating) return;
    const paymentRequestId = this.data.paymentRequestId || payment.paymentRequestId();
    const paymentSequence = (this._paymentSequence || 0) + 1;
    this._paymentSequence = paymentSequence;
    this.setData({ operating: true, paymentRequestId });
    payment.payOrder({ orderId: this.data.orderId, requestId: paymentRequestId }).then(result => {
      if (!this._pageActive || paymentSequence !== this._paymentSequence) return;
      if (result.state === 'CONFIRMED') wx.showToast({ title: '支付成功', icon: 'success' });
      else if (result.state === 'CANCELLED') wx.showToast({ title: '已取消支付', icon: 'none' });
      else if (result.state === 'FAILED') wx.showToast({ title: '支付未完成，请重试', icon: 'none' });
      else wx.showToast({ title: '支付结果确认中，请稍后刷新', icon: 'none' });
      this.setData({ operating: false, paymentRequestId: result.state === 'FAILED' ? '' : paymentRequestId });
      this.loadDetail();
    }).catch(error => {
      if (!this._pageActive || paymentSequence !== this._paymentSequence) return;
      this.setData({ operating: false });
      wx.showToast({ title: error.message || '支付暂时不可用', icon: 'none' });
    });
  },
  operate(event) {
    if (this.data.operating) return;
    const orderAction = event.currentTarget.dataset.action;
    const key = `${this.data.orderId}:${orderAction}`;
    const events = this._operationEvents || (this._operationEvents = {});
    events[key] = events[key] || eventId(orderAction);
    const operationSequence = (this._operationSequence || 0) + 1;
    this._operationSequence = operationSequence;
    this.setData({ operating: true });
    wx.cloud.callFunction({ name: 'orderService', data: { action: 'operate', orderId: this.data.orderId, orderAction, eventId: events[key] } }).then(res => {
      if (!this._pageActive || operationSequence !== this._operationSequence) return;
      const result = res && res.result;
      if (!result || !result.success) throw new Error(result && result.errMsg || '订单操作失败');
      delete events[key];
      this.setData({ operating: false });
      this.loadDetail();
    }).catch(error => { if (!this._pageActive || operationSequence !== this._operationSequence) return; this.setData({ operating: false }); wx.showToast({ title: error.message || '订单操作失败', icon: 'none' }); });
  }
});
