const payment = require('../../services/payment');
const refundService = require('../../services/refund');

const STATUS_TEXT = { PENDING_PAY: '待支付', PAID: '已支付', BAKING: '制作中', READY_FOR_PICKUP: '待自提', SHIPPING: '配送中', FINISHED: '已完成', CANCELLED: '已取消', REFUND_REQUESTED: '退款申请中' };

function eventId(action) { return `${action}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`; }
function formatTime(value) { return value ? new Date(value).toLocaleString('zh-CN') : '' }
const REFUND_TEXT = {
  NONE: '未申请退款', REQUESTED: '退款申请已提交，等待商家审核', PROCESSING: '退款处理中，受理不等于到账',
  SUCCEEDED: '退款成功', REJECTED: '退款申请未通过，订单仍然有效', FAILED: '退款暂未完成，商家会继续处理'
};

function formatRefund(refund) {
  const value = refund || { status: 'NONE', canRequest: false };
  return {
    ...value,
    statusText: REFUND_TEXT[value.status] || '退款状态待确认',
    amountText: (Number(value.amountCents || 0) / 100).toFixed(2),
    requestedText: formatTime(value.requestedAt),
    succeededText: formatTime(value.succeededAt)
  };
}

Page({
  data: { orderId: '', loading: true, operating: false, refundSubmitting: false, paymentRequestId: '', refundRequestId: '', error: '', order: null, refund: null, notifications: [] },
  onLoad(options) { this._pageActive = true; this.setData({ orderId: decodeURIComponent(options.id || '') }); this.loadDetail(); },
  onShow() { this._pageActive = true; this.setData({ operating: false, refundSubmitting: false }); if (this.data.orderId && !this._detailLoadPending) this.loadDetail(); },
  onHide() { this._pageActive = false; this._refundModalOpen = false; this._detailLoadPending = false; this._detailLoadSequence = (this._detailLoadSequence || 0) + 1; this._paymentSequence = (this._paymentSequence || 0) + 1; this._refundSequence = (this._refundSequence || 0) + 1; this._operationSequence = (this._operationSequence || 0) + 1; },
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
      const refund = formatRefund(result.data.refund);
      this.setData({ loading: false, order: { ...order, statusHistory, statusText: STATUS_TEXT[order.status] || order.status, totalText: (Number(order.totalPriceCents || 0) / 100).toFixed(2), createdText: formatTime(order.createdAt), canPay: paymentAvailable && (order.allowedActions || []).includes('startPayment'), canCancel: (order.allowedActions || []).includes('cancel'), canRefund: refund.canRequest }, refund, notifications: (result.data.notifications || []).map(item => ({ ...item, timeText: formatTime(item.createdAt), statusText: STATUS_TEXT[item.to] || item.to })) });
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
  requestRefund() {
    if (this.data.operating || this.data.refundSubmitting || this._refundModalOpen || !this.data.order || !this.data.order.canRefund) return;
    const amountText = this.data.order.totalText;
    this._refundModalOpen = true;
    wx.showModal({
      title: '申请整单退款',
      content: `退款金额 ¥${amountText}。优惠券不会退回，是否继续？`,
      editable: true,
      placeholderText: '可填写退款原因（选填，80字内）',
      success: modal => {
        this._refundModalOpen = false;
        if (!modal.confirm || !this._pageActive) return;
        if (this.data.refundSubmitting) return;
        const reason = String(modal.content || '').trim();
        if (Array.from(reason).length > 80) return wx.showToast({ title: '退款原因最多80字', icon: 'none' });
        const requestId = this.data.refundRequestId || refundService.refundRequestId();
        const refundSequence = (this._refundSequence || 0) + 1;
        this._refundSequence = refundSequence;
        this.setData({ refundSubmitting: true, refundRequestId: requestId });
        refundService.requestWholeRefund({ orderId: this.data.orderId, requestId, reason }).then(() => {
          if (!this._pageActive || refundSequence !== this._refundSequence) return;
          this.setData({ refundSubmitting: false, refundRequestId: '' });
          wx.showToast({ title: '退款申请已提交', icon: 'success' });
          this.loadDetail();
        }).catch(error => {
          if (!this._pageActive || refundSequence !== this._refundSequence) return;
          this.setData({ refundSubmitting: false });
          wx.showToast({ title: error.message || '退款申请失败，请重试', icon: 'none' });
        });
      },
      fail: () => { this._refundModalOpen = false; },
      complete: () => { this._refundModalOpen = false; }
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
