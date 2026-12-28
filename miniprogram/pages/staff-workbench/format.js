'use strict';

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
  // 列表只保留订单摘要，避免推进后把详情里的地址与电话带入列表。
  const { items, receiver, store, ...value } = order || {};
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
      rowId: `${value.orderId}-${index}`,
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

module.exports = { advanceLabel, formatOrder, formatOrderDetail, formatRefund, mergeUnique };
