'use strict';

const staffService = require('../../services/staff');
const club = require('../../services/club');
const { TIERS } = require('../../utils/tiers');
const { advanceLabel, formatOrder, formatOrderDetail, formatRefund, mergeUnique } = require('./format');
const { listState, loadList, applyListChange } = require('./lists');

const MODULE_ROUTES = Object.freeze({
  insights: '/pages/business-insights/business-insights',
  products: '/pages/product-management/product-management',
  decoration: '/pages/store-decoration/store-decoration',
  marketing: '/pages/marketing-management/marketing-management',
  content: '/pages/public-content-admin/public-content-admin',
  store: '/pages/store-settings/store-settings',
  admins: '/pages/admin-management/admin-management'
});

const MODULES = Object.freeze([
  { key: 'orders', name: '订单履约', icon: 'member-1' },
  { key: 'products', name: '商品管理', icon: 'cake' },
  { key: 'decoration', name: '门店装修', icon: 'bakery' },
  { key: 'marketing', name: '会员营销', icon: 'member-6' },
  { key: 'content', name: '内容管理', icon: 'member-7' },
  { key: 'store', name: '门店设置', icon: 'member-5' },
  { key: 'admins', name: '管理员', icon: 'member-4' }
]);

Page({
  data: {
    capabilityState: 'idle',
    capabilityError: '',
    authorized: false,
    roleLabel: '',
    modules: [],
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
    ...listState('order'),
    refundFilters: [
      { key: 'all', status: '', label: '全部' },
      { key: 'requested', status: 'REQUESTED', label: '待审核' },
      { key: 'processing', status: 'PROCESSING', label: '退款中' },
      { key: 'failed', status: 'FAILED', label: '失败' },
      { key: 'rejected', status: 'REJECTED', label: '已拒绝' },
      { key: 'succeeded', status: 'SUCCEEDED', label: '已退款' }
    ],
    refundStatus: '',
    ...listState('refund'),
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
      if (!capability || capability.canUseStaffWorkbench !== true || !['admin', 'super_admin'].includes(capability.role)) {
        this.revokeAndExit('运营工作台已不可用');
        return;
      }
      this.setData({
        capabilityState: 'success',
        capabilityError: '',
        authorized: true,
        roleLabel: capability.role === 'super_admin' ? '超级管理员' : '管理员',
        modules: MODULES.filter(item => item.key !== 'admins' || capability.role === 'super_admin')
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
      modules: [],
      ...listState('order'),
      ...listState('refund'),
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
    if (!this._pageActive || this.data.capabilityState !== 'error') return;
    this.checkCapabilities();
  },

  async onScanMember() {
    if (!this._pageActive || !this.data.authorized || this.data.actionSubmitting || this.data.detailOpen) return;
    const sequence = ++this._actionSequence;
    this.setData({ actionSubmitting: true });
    try {
      const scan = await new Promise((resolve, reject) => {
        wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: resolve, fail: reject });
      });
      if (!this.isCurrentAction(sequence)) return;
      if (!scan || typeof scan.result !== 'string' || !/^\d{12}$/.test(scan.result)) {
        wx.showToast({ title: '请扫描顾客的动态会员码', icon: 'none' });
        return;
      }
      const result = await club.verify(scan.result);
      if (!this.isCurrentAction(sequence)) return;
      if (!result || result.verified !== true || !Number.isInteger(result.level) || !TIERS[result.level - 1]) {
        throw new Error('核验结果无效');
      }
      wx.showModal({
        title: '会员核验通过',
        content: 'LV. ' + result.level + '　' + TIERS[result.level - 1].name + '会员。仅确认会员身份，不涉及扣款或核销。',
        showCancel: false
      });
    } catch (error) {
      if (!this.isCurrentAction(sequence) || (error && /cancel/.test(error.errMsg))) return;
      const code = error && error.code;
      if (code === 'FORBIDDEN' || code === 'UNAUTHENTICATED' || (error && staffService.isAccessError(error))) {
        return this.revokeAndExit('当前账号无会员核验权限');
      }
      let title = '核验未完成，请刷新会员码后重试';
      if (code === 'CODE_INVALID') title = '会员码无效或已过期，请刷新';
      if (code === 'TOO_MANY_ATTEMPTS') title = '尝试次数过多，请 10 分钟后重试';
      if (['CLUB_DISABLED', 'FORBIDDEN_ACTION', 'CLUB_NOT_CONFIGURED'].includes(code)) title = '会员码暂未开放';
      wx.showToast({ title, icon: 'none' });
    } finally {
      if (this.isCurrentAction(sequence)) this.setData({ actionSubmitting: false });
    }
  },

  onModuleTap(event) {
    if (!this.data.authorized || this.data.actionSubmitting) return;
    const key = event.currentTarget.dataset.key;
    if (key === 'orders') {
      this.setData({ activeTab: 'orders' });
      this.loadOrders(true);
      return;
    }
    if (key !== 'insights' && !this.data.modules.some(item => item.key === key)) return;
    if (!Object.prototype.hasOwnProperty.call(MODULE_ROUTES, key)) return;
    const url = MODULE_ROUTES[key];
    if (url) wx.navigateTo({ url });
  },

  onTabTap(event) {
    if (!this.data.authorized || this.data.actionSubmitting) return;
    const tab = event.currentTarget.dataset.tab;
    if (!['orders', 'refunds'].includes(tab) || tab === this.data.activeTab) return;
    this.closeOrderDetail();
    this.setData({ activeTab: tab });
    if (tab === 'refunds') this.loadRefunds(true);
    else this.loadOrders(true);
  },

  onOrderFilterTap(event) {
    if (!this.data.authorized || this.data.actionSubmitting) return;
    const status = event.currentTarget.dataset.status || '';
    if (status === this.data.orderStatus) return;
    this.setData({ orderStatus: status });
    this.loadOrders(true);
  },

  onRefundFilterTap(event) {
    if (!this.data.authorized || this.data.actionSubmitting) return;
    const status = event.currentTarget.dataset.status || '';
    if (status === this.data.refundStatus) return;
    this.setData({ refundStatus: status });
    this.loadRefunds(true);
  },

  loadOrders(reset = false) {
    return loadList(this, staffService, 'order', reset);
  },

  loadRefunds(reset = false) {
    return loadList(this, staffService, 'refund', reset);
  },

  onRefreshList() {
    if (!this.data.authorized || this.data.actionSubmitting || this.data.detailOpen) return;
    if (this.data.activeTab === 'refunds') return this.loadRefunds(true);
    return this.loadOrders(true);
  },

  onReachBottom() {
    if (this.data.actionSubmitting || this.data.detailOpen) return;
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
    if (!this.data.authorized || this.data.actionSubmitting) return;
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
      title: source.actionLabel,
      content: `订单 ${orderId}（${source.fulfillmentLabel}，${source.totalPriceText}），确认${source.actionLabel}吗？`,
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
      const patch = { actionSubmitting: false };
      if (this.data.orderDetail && this.data.orderDetail.orderId === updated.orderId) patch.orderDetail = updated;
      applyListChange(this, 'order', result.order, patch);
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
      content: `订单 ${refund.orderId}，退款金额 ${refund.amountText}。${content}`,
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
      title: `拒绝退款 ${refund.amountText}`,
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
      applyListChange(this, 'refund', result.refund, { actionSubmitting: false });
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
  }
});

module.exports = { advanceLabel, formatOrder, formatRefund, mergeUnique };
