'use strict';

const staffService = require('../../services/staff');

const ORDER_STATUS_LABELS = Object.freeze({
  PENDING_PAY: '待支付',
  PAID: '待制作',
  BAKING: '制作中',
  READY_FOR_PICKUP: '待自提',
  SHIPPING: '配送中',
  FINISHED: '已完成',
  CANCELLED: '已取消'
});

const REFUND_STATUS_LABELS = Object.freeze({
  NONE: '无退款',
  REQUESTED: '待审核',
  PROCESSING: '退款中',
  SUCCEEDED: '已退款',
  FAILED: '退款失败',
  REJECTED: '已拒绝'
});

const BLOCKING_REFUNDS = Object.freeze(['REQUESTED', 'PROCESSING', 'FAILED', 'SUCCEEDED']);
const MODULE_ROUTES = Object.freeze({
  products: '/pages/product-management/product-management',
  content: '/pages/public-content-admin/public-content-admin',
  store: '/pages/store-settings/store-settings',
  admins: '/pages/admin-management/admin-management'
});

function money(cents) {
  return Number.isSafeInteger(cents) ? `¥${(cents / 100).toFixed(2)}` : '--';
}

function dateTime(value) {
  if (!Number.isFinite(value)) return '--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--';
  const pad = part => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function resourceId(item, field) {
  return item && (item[field] || item._id) || '';
}

function mergeUnique(current, incoming, field) {
  const merged = [];
  const positions = new Map();
  [...(current || []), ...(incoming || [])].forEach(item => {
    const id = resourceId(item, field);
    if (!id) return;
    if (positions.has(id)) merged[positions.get(id)] = item;
    else {
      positions.set(id, merged.length);
      merged.push(item);
    }
  });
  return merged;
}

function advanceLabel(order) {
  if (!order) return '';
  if (order.status === 'PAID') return '开始制作';
  if (order.status === 'BAKING') {
    return order.fulfillmentType === 'DELIVERY' ? '开始配送' : '标记待自提';
  }
  if (['READY_FOR_PICKUP', 'SHIPPING'].includes(order.status)) return '完成订单';
  return '';
}

function formatOrder(order) {
  const value = order || {};
  const refundStatus = value.refundStatus || 'NONE';
  const actionLabel = advanceLabel(value);
  const schedule = value.scheduleSlot || {};
  return {
    ...value,
    orderId: resourceId(value, 'orderId'),
    fulfillmentLabel: value.fulfillmentType === 'DELIVERY' ? '配送' : '自提',
    statusLabel: ORDER_STATUS_LABELS[value.status] || value.status || '未知',
    refundStatus,
    refundStatusLabel: REFUND_STATUS_LABELS[refundStatus] || refundStatus,
    refundHint: refundStatus === 'NONE' ? '' : `退款：${REFUND_STATUS_LABELS[refundStatus] || refundStatus}`,
    totalPriceText: money(value.totalPriceCents),
    updatedAtText: dateTime(value.updatedAt),
    scheduleText: schedule.label || (Number.isFinite(schedule.startAt) ? dateTime(schedule.startAt) : ''),
    actionLabel,
    canAdvance: Boolean(actionLabel) && Number.isSafeInteger(value.version) && value.version >= 1
      && !value.fulfillmentPaused && !BLOCKING_REFUNDS.includes(refundStatus)
  };
}

function formatOrderDetail(order) {
  const value = formatOrder(order);
  const receiver = order && order.receiver || null;
  const store = order && order.store || null;
  return {
    ...value,
    items: (Array.isArray(order && order.items) ? order.items : []).map((item, index) => ({
      ...item,
      rowId: item.goodsId || `${value.orderId}-${index}`,
      priceText: money(item.unitPriceCents),
      quantity: Number.isSafeInteger(item.quantity) ? item.quantity : 0,
      specText: item.specText || ''
    })),
    receiverName: receiver && receiver.name || '',
    receiverPhone: receiver && receiver.phone || '',
    receiverAddress: receiver && receiver.formattedAddress || '',
    storeName: store && store.name || '',
    storeAddress: store && store.address || ''
  };
}

function formatRefund(refund) {
  const value = refund || {};
  return {
    ...value,
    refundId: resourceId(value, 'refundId'),
    statusLabel: REFUND_STATUS_LABELS[value.status] || value.status || '未知',
    amountText: money(value.amountCents),
    updatedAtText: dateTime(value.updatedAt),
    requestedAtText: dateTime(value.requestedAt),
    canReview: value.status === 'REQUESTED' && Number.isSafeInteger(value.version) && value.version >= 1,
    canQuery: ['PROCESSING', 'FAILED'].includes(value.status),
    canRetry: value.status === 'FAILED' && Number.isSafeInteger(value.version) && value.version >= 1
  };
}

Page({
  data: {
    capabilityState: 'idle',
    capabilityError: '',
    authorized: false,
    roleLabel: '',
    modules: [
      { key: 'orders', name: '订单履约', note: '处理制作、配送与退款', icon: '📦' },
      { key: 'products', name: '商品管理', note: '维护蛋糕款式与规格', icon: '🎂' },
      { key: 'content', name: '内容管理', note: '维护下单须知与经营证照', icon: '📝' },
      { key: 'store', name: '门店设置', note: '维护门店与履约配置', icon: '🏪' },
      { key: 'admins', name: '管理员管理', note: '维护运营权限', icon: '👥' }
    ],
    activeTab: 'orders',
    orderFilters: [
      { key: 'all', status: '', label: '全部' },
      { key: 'paid', status: 'PAID', label: '待制作' },
      { key: 'baking', status: 'BAKING', label: '制作中' },
      { key: 'pickup', status: 'READY_FOR_PICKUP', label: '待自提' },
      { key: 'shipping', status: 'SHIPPING', label: '配送中' },
      { key: 'finished', status: 'FINISHED', label: '已完成' }
    ],
    orderStatus: '',
    orderState: 'idle',
    orderError: '',
    orderLoadMoreError: '',
    orders: [],
    orderCursor: null,
    orderHasMore: true,
    orderLoadingMore: false,
    refundFilters: [
      { key: 'all', status: '', label: '全部' },
      { key: 'requested', status: 'REQUESTED', label: '待审核' },
      { key: 'processing', status: 'PROCESSING', label: '退款中' },
      { key: 'failed', status: 'FAILED', label: '失败' },
      { key: 'rejected', status: 'REJECTED', label: '已拒绝' },
      { key: 'succeeded', status: 'SUCCEEDED', label: '已退款' }
    ],
    refundStatus: '',
    refundState: 'idle',
    refundError: '',
    refundLoadMoreError: '',
    refunds: [],
    refundCursor: null,
    refundHasMore: true,
    refundLoadingMore: false,
    detailOpen: false,
    detailOrderId: '',
    detailState: 'idle',
    detailError: '',
    orderDetail: null,
    actionSubmitting: false
  },

  onLoad() {
    this._pageActive = true;
    this._skipFirstShow = true;
    this._capabilitySequence = 0;
    this._orderSequence = 0;
    this._refundSequence = 0;
    this._detailSequence = 0;
    this._actionSequence = 0;
    this._requestIds = Object.create(null);
    this.checkCapabilities();
  },

  onShow() {
    this._pageActive = true;
    if (this._skipFirstShow) {
      this._skipFirstShow = false;
      return;
    }
    this.checkCapabilities();
  },

  onHide() {
    this.deactivatePage();
  },

  onUnload() {
    this.deactivatePage();
  },

  deactivatePage() {
    this._pageActive = false;
    this._capabilitySequence += 1;
    this.clearProtectedData({ capabilityState: 'idle', capabilityError: '' });
  },

  checkCapabilities() {
    const sequence = ++this._capabilitySequence;
    this.clearProtectedData({ capabilityState: 'loading', capabilityError: '' });
    return staffService.getCapabilities().then(capability => {
      if (!this._pageActive || sequence !== this._capabilitySequence) return;
      if (!capability.canUseStaffWorkbench || capability.role !== 'admin') {
        this.revokeAndExit('运营工作台已不可用');
        return;
      }
      this.setData({
        capabilityState: 'success',
        capabilityError: '',
        authorized: true,
        roleLabel: '管理员'
      });
      if (this.data.activeTab === 'refunds') this.loadRefunds(true);
      else this.loadOrders(true);
    }).catch(error => {
      if (!this._pageActive || sequence !== this._capabilitySequence) return;
      if (staffService.isAccessError(error)) {
        this.revokeAndExit(error.message);
        return;
      }
      this.clearProtectedData({
        capabilityState: 'error',
        capabilityError: error.message || '权限校验失败'
      });
    });
  },

  clearProtectedData(extra = {}) {
    this._orderSequence += 1;
    this._refundSequence += 1;
    this._detailSequence += 1;
    this._actionSequence += 1;
    this.setData({
      authorized: false,
      roleLabel: '',
      orderState: 'idle',
      orderError: '',
      orderLoadMoreError: '',
      orders: [],
      orderCursor: null,
      orderHasMore: true,
      orderLoadingMore: false,
      refundState: 'idle',
      refundError: '',
      refundLoadMoreError: '',
      refunds: [],
      refundCursor: null,
      refundHasMore: true,
      refundLoadingMore: false,
      detailOpen: false,
      detailOrderId: '',
      detailState: 'idle',
      detailError: '',
      orderDetail: null,
      actionSubmitting: false,
      ...extra
    });
  },

  revokeAndExit(message) {
    this.clearProtectedData({ capabilityState: 'error', capabilityError: message || '' });
    wx.showToast({ title: message || '无法访问运营工作台', icon: 'none' });
    wx.navigateBack({
      delta: 1,
      fail: () => wx.switchTab({ url: '/pages/my/my' })
    });
  },

  onRetryCapabilities() {
    this._pageActive = true;
    this.checkCapabilities();
  },

  onModuleTap(event) {
    if (!this.data.authorized) return;
    const key = event.currentTarget.dataset.key;
    if (key === 'orders') {
      this.setData({ activeTab: 'orders' });
      this.loadOrders(true);
      return;
    }
    const url = MODULE_ROUTES[key];
    if (url) wx.navigateTo({ url });
  },

  onTabTap(event) {
    if (!this.data.authorized) return;
    const tab = event.currentTarget.dataset.tab;
    if (!['orders', 'refunds'].includes(tab) || tab === this.data.activeTab) return;
    this.closeOrderDetail();
    this.setData({ activeTab: tab });
    if (tab === 'refunds') this.loadRefunds(true);
    else this.loadOrders(true);
  },

  onOrderFilterTap(event) {
    if (!this.data.authorized) return;
    const status = event.currentTarget.dataset.status || '';
    if (status === this.data.orderStatus) return;
    this.setData({ orderStatus: status });
    this.loadOrders(true);
  },

  onRefundFilterTap(event) {
    if (!this.data.authorized) return;
    const status = event.currentTarget.dataset.status || '';
    if (status === this.data.refundStatus) return;
    this.setData({ refundStatus: status });
    this.loadRefunds(true);
  },

  loadOrders(reset = false) {
    if (!this.data.authorized) return Promise.resolve();
    if (!reset && (this.data.orderLoadingMore || !this.data.orderHasMore)) return Promise.resolve();
    const sequence = ++this._orderSequence;
    const cursor = reset ? null : this.data.orderCursor;
    if (reset) {
      this.setData({
        orderState: 'loading', orderError: '', orderLoadMoreError: '', orders: [],
        orderCursor: null, orderHasMore: true, orderLoadingMore: false
      });
    } else {
      this.setData({ orderLoadingMore: true, orderLoadMoreError: '' });
    }
    return staffService.listOrders({ status: this.data.orderStatus, cursor, pageSize: 20 }).then(result => {
      if (!this._pageActive || !this.data.authorized || sequence !== this._orderSequence) return;
      const incoming = result.orders.map(formatOrder);
      const orders = reset ? incoming : mergeUnique(this.data.orders, incoming, 'orderId');
      this.setData({
        orders,
        orderState: orders.length ? 'success' : 'empty',
        orderError: '',
        orderLoadMoreError: '',
        orderCursor: result.nextCursor,
        orderHasMore: Boolean(result.hasMore && result.nextCursor),
        orderLoadingMore: false
      });
    }).catch(error => {
      if (!this._pageActive || sequence !== this._orderSequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      if (reset) {
        this.setData({
          orderState: 'error', orderError: error.message, orders: [],
          orderCursor: null, orderHasMore: true, orderLoadingMore: false
        });
      } else {
        this.setData({ orderLoadingMore: false, orderLoadMoreError: error.message });
      }
    });
  },

  loadRefunds(reset = false) {
    if (!this.data.authorized) return Promise.resolve();
    if (!reset && (this.data.refundLoadingMore || !this.data.refundHasMore)) return Promise.resolve();
    const sequence = ++this._refundSequence;
    const cursor = reset ? null : this.data.refundCursor;
    if (reset) {
      this.setData({
        refundState: 'loading', refundError: '', refundLoadMoreError: '', refunds: [],
        refundCursor: null, refundHasMore: true, refundLoadingMore: false
      });
    } else {
      this.setData({ refundLoadingMore: true, refundLoadMoreError: '' });
    }
    return staffService.listRefunds({ status: this.data.refundStatus, cursor, limit: 20 }).then(result => {
      if (!this._pageActive || !this.data.authorized || sequence !== this._refundSequence) return;
      const incoming = result.refunds.map(formatRefund);
      const refunds = reset ? incoming : mergeUnique(this.data.refunds, incoming, 'refundId');
      this.setData({
        refunds,
        refundState: refunds.length ? 'success' : 'empty',
        refundError: '',
        refundLoadMoreError: '',
        refundCursor: result.nextCursor,
        refundHasMore: Boolean(result.hasMore && result.nextCursor),
        refundLoadingMore: false
      });
    }).catch(error => {
      if (!this._pageActive || sequence !== this._refundSequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      if (reset) {
        this.setData({
          refundState: 'error', refundError: error.message, refunds: [],
          refundCursor: null, refundHasMore: true, refundLoadingMore: false
        });
      } else {
        this.setData({ refundLoadingMore: false, refundLoadMoreError: error.message });
      }
    });
  },

  onReachBottom() {
    if (this.data.activeTab === 'refunds') this.loadRefunds(false);
    else this.loadOrders(false);
  },

  onRetryOrders() {
    this.loadOrders(true);
  },

  onRetryRefunds() {
    this.loadRefunds(true);
  },

  onRetryOrderMore() {
    this.loadOrders(false);
  },

  onRetryRefundMore() {
    this.loadRefunds(false);
  },

  onOrderTap(event) {
    if (!this.data.authorized) return;
    const orderId = event.currentTarget.dataset.id;
    if (!orderId) return;
    const sequence = ++this._detailSequence;
    this.setData({ detailOpen: true, detailOrderId: orderId, detailState: 'loading', detailError: '', orderDetail: null });
    staffService.getOrderDetail({ orderId }).then(order => {
      if (!this._pageActive || !this.data.authorized || sequence !== this._detailSequence) return;
      this.setData({ detailState: 'success', detailError: '', orderDetail: formatOrderDetail(order) });
    }).catch(error => {
      if (!this._pageActive || sequence !== this._detailSequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({ detailState: 'error', detailError: error.message, orderDetail: null });
    });
  },

  onRetryOrderDetail() {
    if (this.data.detailOrderId) {
      this.onOrderTap({ currentTarget: { dataset: { id: this.data.detailOrderId } } });
    }
  },

  onDrawerTap() {},

  closeOrderDetail() {
    this._detailSequence += 1;
    this.setData({ detailOpen: false, detailOrderId: '', detailState: 'idle', detailError: '', orderDetail: null });
  },

  onAdvanceOrder(event) {
    if (!this.data.authorized || this.data.actionSubmitting) return;
    const orderId = event.currentTarget.dataset.id;
    const source = (this.data.orderDetail && this.data.orderDetail.orderId === orderId)
      ? this.data.orderDetail : this.data.orders.find(order => order.orderId === orderId);
    if (!source || !source.canAdvance) return;
    const actionSequence = ++this._actionSequence;
    this.setData({ actionSubmitting: true });
    wx.showModal({
      title: '确认推进订单',
      content: `确认将订单推进到“${source.actionLabel}”吗？`,
      confirmText: '确认',
      success: result => {
        if (!this.isCurrentAction(actionSequence)) return;
        if (!result.confirm) {
          this.setData({ actionSubmitting: false });
          return;
        }
        this.submitOrderAdvance(source, actionSequence);
      },
      fail: () => {
        if (this.isCurrentAction(actionSequence)) this.setData({ actionSubmitting: false });
      }
    });
  },

  isCurrentAction(actionSequence) {
    return this._pageActive && this.data.authorized && actionSequence === this._actionSequence;
  },

  submitOrderAdvance(order, actionSequence) {
    const key = `order:${order.orderId}:${order.version}`;
    const requestId = this._requestIds[key] || staffService.createRequestId('order');
    this._requestIds[key] = requestId;
    staffService.advanceOrder({
      orderId: order.orderId,
      requestId,
      expectedVersion: order.version
    }).then(result => {
      if (!this.isCurrentAction(actionSequence)) return;
      delete this._requestIds[key];
      const updated = formatOrderDetail(result.order);
      const orders = this.data.orders.map(item => item.orderId === updated.orderId ? formatOrder(result.order) : item);
      const patch = { orders, actionSubmitting: false };
      if (this.data.orderDetail && this.data.orderDetail.orderId === updated.orderId) patch.orderDetail = updated;
      this.setData(patch);
      wx.showToast({ title: result.idempotent ? '订单状态已同步' : '订单已推进', icon: 'success' });
    }).catch(error => {
      if (!this.isCurrentAction(actionSequence)) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({ actionSubmitting: false });
      wx.showToast({ title: error.message, icon: 'none' });
      if (staffService.isConflictError(error)) {
        delete this._requestIds[key];
        this.closeOrderDetail();
        this.loadOrders(true);
      }
    });
  },

  onApproveRefund(event) {
    this.confirmRefundAction(event.currentTarget.dataset.id, 'approve', '确认通过该退款申请吗？');
  },

  onRetryRefund(event) {
    this.confirmRefundAction(event.currentTarget.dataset.id, 'retry', '确认重试该笔退款吗？');
  },

  confirmRefundAction(refundId, action, content) {
    if (!this.data.authorized || this.data.actionSubmitting || !refundId) return;
    const refund = this.data.refunds.find(item => item.refundId === refundId);
    if (!refund || (action === 'approve' && !refund.canReview) || (action === 'retry' && !refund.canRetry)) return;
    const actionSequence = ++this._actionSequence;
    this.setData({ actionSubmitting: true });
    wx.showModal({
      title: action === 'approve' ? '退款审核' : '重试退款',
      content,
      success: result => {
        if (!this.isCurrentAction(actionSequence)) return;
        if (!result.confirm) {
          this.setData({ actionSubmitting: false });
          return;
        }
        this.submitRefundAction(refund, action, undefined, actionSequence);
      },
      fail: () => {
        if (this.isCurrentAction(actionSequence)) this.setData({ actionSubmitting: false });
      }
    });
  },

  onRejectRefund(event) {
    if (!this.data.authorized || this.data.actionSubmitting) return;
    const refund = this.data.refunds.find(item => item.refundId === event.currentTarget.dataset.id);
    if (!refund || !refund.canReview) return;
    const actionSequence = ++this._actionSequence;
    this.setData({ actionSubmitting: true });
    wx.showModal({
      title: '拒绝退款',
      editable: true,
      placeholderText: '请填写拒绝原因（80 字内）',
      confirmText: '确认拒绝',
      success: result => {
        if (!this.isCurrentAction(actionSequence)) return;
        if (!result.confirm) {
          this.setData({ actionSubmitting: false });
          return;
        }
        const reason = typeof result.content === 'string' ? result.content.trim() : '';
        if (!reason || Array.from(reason).length > 80) {
          this.setData({ actionSubmitting: false });
          wx.showToast({ title: '请填写 1-80 字的拒绝原因', icon: 'none' });
          return;
        }
        this.submitRefundAction(refund, 'reject', reason, actionSequence);
      },
      fail: () => {
        if (this.isCurrentAction(actionSequence)) this.setData({ actionSubmitting: false });
      }
    });
  },

  onQueryRefund(event) {
    if (!this.data.authorized || this.data.actionSubmitting) return;
    const refund = this.data.refunds.find(item => item.refundId === event.currentTarget.dataset.id);
    if (!refund || !refund.canQuery) return;
    const actionSequence = ++this._actionSequence;
    this.setData({ actionSubmitting: true });
    this.submitRefundAction(refund, 'query', undefined, actionSequence);
  },

  submitRefundAction(refund, action, reason, actionSequence) {
    const key = `refund:${action}:${refund.refundId}:${refund.version}`;
    const requestId = this._requestIds[key] || staffService.createRequestId('refund');
    if (action !== 'query') this._requestIds[key] = requestId;
    let operation;
    if (action === 'query') operation = staffService.queryRefund({ refundId: refund.refundId });
    else if (action === 'retry') {
      operation = staffService.retryRefund({ refundId: refund.refundId, requestId, expectedVersion: refund.version });
    } else {
      operation = staffService.reviewRefund({
        refundId: refund.refundId,
        decision: action,
        reason,
        requestId,
        expectedVersion: refund.version
      });
    }
    operation.then(result => {
      if (!this.isCurrentAction(actionSequence)) return;
      delete this._requestIds[key];
      this.applyRefundResponse(result.refund);
      this.setData({ actionSubmitting: false });
      wx.showToast({ title: result.providerPending ? '已查询，等待平台更新' : '退款状态已更新', icon: 'none' });
    }).catch(error => {
      if (!this.isCurrentAction(actionSequence)) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({ actionSubmitting: false });
      wx.showToast({ title: error.message, icon: 'none' });
      if (staffService.isConflictError(error)) {
        delete this._requestIds[key];
        this.loadRefunds(true);
      }
    });
  },

  applyRefundResponse(refund) {
    const updated = formatRefund(refund);
    let refunds = this.data.refunds.map(item => item.refundId === updated.refundId ? updated : item);
    if (this.data.refundStatus && updated.status !== this.data.refundStatus) {
      refunds = refunds.filter(item => item.refundId !== updated.refundId);
    }
    this.setData({ refunds, refundState: refunds.length ? 'success' : 'empty' });
  }
});

module.exports = { advanceLabel, formatOrder, formatRefund, mergeUnique };
