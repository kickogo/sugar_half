'use strict';

const orderService = require('../../services/orders');
const payment = require('../../services/payment');
const refundService = require('../../services/refund');
const { formatOrder, formatTime, statusLabel } = require('../../utils/order-view');

const REFUND_TEXT = {
  NONE: '未申请退款', REQUESTED: '退款申请已提交，等待商家审核', PROCESSING: '退款处理中，受理不等于到账',
  SUCCEEDED: '退款成功', REJECTED: '退款申请未通过，订单仍然有效', FAILED: '退款暂未完成，商家会继续处理'
};

function formatRefund(refund) {
  const value = refund || { status: 'NONE', canRequest: false };
  const amount = value.amountCents;
  return {
    ...value,
    statusText: REFUND_TEXT[value.status] || '退款状态待确认',
    amountText: Number.isSafeInteger(amount) && amount >= 0 ? (amount / 100).toFixed(2) : '--',
    requestedText: formatTime(value.requestedAt),
    succeededText: formatTime(value.succeededAt)
  };
}

function timeline(events, timeField) {
  if (!Array.isArray(events)) return [];
  return events.filter(item => item && typeof item === 'object').map(item => ({
    ...item, statusText: statusLabel(item.to), timeText: formatTime(item[timeField])
  }));
}

function detailView(payload, orderId) {
  const raw = payload && payload.order;
  if (!raw || raw._id !== orderId) throw new Error('订单信息不匹配，请重试');
  const actions = Array.isArray(raw.allowedActions) ? raw.allowedActions : [];
  const payable = Number.isSafeInteger(raw.totalPriceCents) && raw.totalPriceCents > 0;
  const refund = formatRefund(payload.refund);
  const order = {
    ...formatOrder(raw),
    club: raw.club ? {
      level: raw.club.level,
      discount: (raw.club.discountCents / 100).toFixed(2), coupon: (raw.club.couponCents / 100).toFixed(2),
      balance: (raw.club.balanceUsedCents / 100).toFixed(2)
    } : null,
    statusHistory: timeline(raw.statusHistory, 'at'),
    canPay: payable && actions.includes('startPayment') &&
      Boolean(payload.capabilities && payload.capabilities.paymentAvailable === true),
    canCancel: actions.includes('cancel'),
    canRefund: payable && actions.includes('requestRefund') && refund.status === 'NONE' && refund.canRequest === true
  };
  return { order, refund, notifications: timeline(payload.notifications, 'createdAt') };
}

function readOrderId(options) {
  if (!options || typeof options.id !== 'string') return '';
  try {
    const id = decodeURIComponent(options.id);
    return id.length <= 64 && id.trim() === id ? id : '';
  } catch (_) { return ''; }
}

Page({
  data: {
    orderId: '', loading: true, operating: false, refundSubmitting: false,
    paymentRequestId: '', refundRequestId: '', error: '', order: null, refund: null, notifications: []
  },
  onLoad(options) {
    this.setData({ orderId: readOrderId(options) });
  },
  onShow() {
    this._pageActive = true;
    this._visit = {};
    this.setData({ operating: false, refundSubmitting: false });
    return this.loadDetail();
  },
  onHide() {
    this._pageActive = false;
    this._prompt = null;
    this._detailRead = null;
    this._visit = null;
  },
  onUnload() { this.onHide(); },

  async loadDetail() {
    if (!this._pageActive || this._detailRead || (this._action && this._action.visit === this._visit)) return;
    const { orderId } = this.data;
    if (!orderId) return this.setData({ loading: false, error: '订单标识缺失或无效' });
    const request = this._detailRead = {};
    this._prompt = null;
    this.setData({ loading: true, error: '', order: null });
    try {
      const res = await orderService.detail(orderId);
      if (request !== this._detailRead) return;
      const result = res && res.result;
      if (!result || result.success !== true) throw new Error(result && result.errMsg || '订单详情加载失败');
      this.setData({ loading: false, ...detailView(result.data, orderId) });
    } catch (error) {
      if (request === this._detailRead) {
        this.setData({ loading: false, error: error.message || '订单详情加载失败', refund: null, notifications: [] });
      }
    } finally {
      if (request === this._detailRead) this._detailRead = null;
    }
  },

  canStart(permission) {
    const { orderId, order, operating, refundSubmitting, error } = this.data;
    return this._pageActive && !this._detailRead && !this._prompt && !this._action &&
      !operating && !refundSubmitting && !error && orderId && order && order[permission] === true;
  },

  // 弹窗关闭时核对当前页面和订单，避免旧回调操作刷新后的订单。
  confirmAction(permission, options, submit) {
    if (!this.canStart(permission)) return;
    const prompt = this._prompt = {};
    const orderId = this.data.orderId;
    const release = () => { if (prompt === this._prompt) this._prompt = null; };
    wx.showModal({
      ...options,
      success: modal => {
        if (prompt !== this._prompt) return;
        release();
        if (modal.confirm && orderId === this.data.orderId && this.canStart(permission)) submit(modal);
      },
      fail: release,
      complete: release
    });
  },

  async pay() {
    if (!this.canStart('canPay')) return;
    const requestId = this.data.paymentRequestId || payment.paymentRequestId();
    const action = this._action = { visit: this._visit };
    this.setData({ operating: true, paymentRequestId: requestId });
    try {
      const result = await payment.payOrder({ orderId: this.data.orderId, requestId });
      if (action.visit !== this._visit) return;
      if (result.state === 'CONFIRMED') wx.showToast({ title: '支付成功', icon: 'success' });
      else if (result.state === 'CANCELLED') wx.showToast({ title: '已取消支付', icon: 'none' });
      else if (result.state === 'FAILED') wx.showToast({ title: '支付未完成，请重试', icon: 'none' });
      else wx.showToast({ title: '支付结果确认中，请稍后刷新', icon: 'none' });
      if (result.state === 'FAILED') this.setData({ paymentRequestId: '' });
    } catch (error) {
      if (action.visit === this._visit) wx.showToast({ title: error.message || '支付暂时不可用', icon: 'none' });
      return;
    } finally {
      this._action = null;
      if (action.visit === this._visit) this.setData({ operating: false });
    }
    return this.loadDetail();
  },

  requestRefund() {
    if (!this.canStart('canRefund')) return;
    this.confirmAction('canRefund', {
      title: '申请整单退款',
      content: '退款金额 ¥' + this.data.order.totalText + '。优惠券不会退回，是否继续？',
      editable: true,
      placeholderText: '可填写退款原因（选填，80字内）'
    }, modal => {
      const reason = String(modal.content || '').trim();
      if (Array.from(reason).length > 80) return wx.showToast({ title: '退款原因最多80字', icon: 'none' });
      const requestId = this.data.refundRequestId || refundService.refundRequestId();
      this.setData({ refundRequestId: requestId });
      this.submitAction('refund', () => refundService.requestWholeRefund({ orderId: this.data.orderId, requestId, reason }));
    });
  },

  operate(event) {
    const dataset = event && event.currentTarget && event.currentTarget.dataset;
    if (!dataset || dataset.action !== 'cancel') return;
    this.confirmAction('canCancel', {
      title: '确认取消订单？',
      content: '取消后无法恢复，如需购买请重新下单。',
      confirmText: '取消订单', cancelText: '保留订单', confirmColor: '#ad304c'
    }, () => {
      this._cancelEvent = this._cancelEvent || 'cancel_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
      this.submitAction('cancel', async () => {
        const res = await orderService.operate(this.data.orderId, 'cancel', this._cancelEvent);
        const result = res && res.result;
        if (!result || result.success !== true) throw new Error(result && result.errMsg || '取消订单失败');
      });
    });
  },

  async submitAction(kind, send) {
    const isRefund = kind === 'refund';
    const action = this._action = { visit: this._visit };
    this.setData(isRefund ? { refundSubmitting: true } : { operating: true });
    try {
      await send();
      if (action.visit !== this._visit) return;
      if (isRefund) this.setData({ refundRequestId: '' });
      else this._cancelEvent = null;
      wx.showToast({ title: isRefund ? '退款申请已提交' : '订单已取消', icon: 'success' });
    } catch (error) {
      if (action.visit === this._visit) {
        wx.showToast({ title: error.message || (isRefund ? '退款申请失败，请重试' : '取消订单失败'), icon: 'none' });
      }
      return;
    } finally {
      this._action = null;
      if (action.visit === this._visit) this.setData({ operating: false, refundSubmitting: false });
    }
    return this.loadDetail();
  }
});
