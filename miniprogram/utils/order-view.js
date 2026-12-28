'use strict';

const { formatMoney, formatSpecLines } = require('./goods-spec');

const STATUS = {
  PENDING_PAY: '待支付', PAID: '已支付', BAKING: '制作中', READY_FOR_PICKUP: '待自提',
  SHIPPING: '配送中', FINISHED: '已完成', CANCELLED: '已取消', REFUND_REQUESTED: '退款申请中'
};

function statusLabel(status) {
  return Object.prototype.hasOwnProperty.call(STATUS, status) ? STATUS[status] : '状态待确认';
}

// 订单时间按门店北京时间显示，不依赖设备所在时区。
function formatTime(value) {
  if (value == null || value === '') return '';
  const stamp = typeof value === 'string' && !/^\d+$/.test(value) ? Date.parse(value) : Number(value);
  const date = new Date(stamp + 8 * 3600000);
  return Number.isFinite(stamp) && stamp > 0 && Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 16).replace('T', ' ') : '';
}

function formatLine(row, index) {
  const spec = formatSpecLines(row.spec);
  const quantity = Number.isSafeInteger(row.quantity) && row.quantity > 0 ? row.quantity : null;
  const unitText = formatMoney(row.unitPriceCents);
  return {
    ...row,
    lineKey: 'item-' + index,
    name: row.name || '历史订单商品',
    specLabel: row.specText || (typeof row.spec === 'string' ? row.spec : [spec.core, spec.extra].filter(Boolean).join(' · ')),
    unitText,
    quantity,
    lineText: unitText !== '--' && quantity ? formatMoney(row.unitPriceCents * quantity) : '--'
  };
}

function formatOrder(order) {
  const items = Array.isArray(order.items) ? order.items.filter(Boolean).map(formatLine) : [];
  const first = items[0];
  const count = items.length && items.every(row => row.quantity)
    ? items.reduce((sum, row) => sum + row.quantity, 0) : 0;
  return {
    ...order, items,
    itemSummary: first ? first.name + (items.length > 1 ? ' 等' + items.length + '款' : '') : '历史订单商品',
    cover: first && first.imageUrl || '/image/icon/cake.png',
    countText: Number.isSafeInteger(count) && count ? '共 ' + count + ' 件' : '',
    statusText: statusLabel(order.status),
    fulfillmentText: order.fulfillmentType === 'DELIVERY' ? '同城配送'
      : order.fulfillmentType === 'STORE_PICKUP' ? '到店自提' : '取货方式未记录',
    totalText: formatMoney(order.totalPriceCents),
    subtotalText: formatMoney(order.subtotalCents),
    deliveryFeeText: formatMoney(order.deliveryFeeCents),
    createdText: formatTime(order.createdAt) || '时间未记录'
  };
}

module.exports = { formatOrder, formatTime, statusLabel };
