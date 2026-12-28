'use strict';

const STAFF_ROLES = Object.freeze(['admin', 'super_admin']);
const STAFF_ORDER_STATUSES = Object.freeze([
  'PENDING_PAY', 'PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED', 'CANCELLED'
]);
const FORBIDDEN_IDENTITY_FIELDS = Object.freeze([
  '_openid', 'openid', 'OPENID', 'role', 'isAdmin', 'actor'
]);

function forbiddenIdentityFields(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return [];
  return FORBIDDEN_IDENTITY_FIELDS.filter(field => Object.prototype.hasOwnProperty.call(event, field));
}

function normalizePageSize(value, BusinessError) {
  if (value === undefined || value === null) return 20;
  if (!Number.isSafeInteger(value) || value < 1 || value > 50) {
    throw new BusinessError('INVALID_ARGUMENT', 'pageSize must be an integer between 1 and 50');
  }
  return value;
}

function normalizeStatus(value, BusinessError) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !STAFF_ORDER_STATUSES.includes(value)) {
    throw new BusinessError('INVALID_ARGUMENT', 'status is invalid');
  }
  return value;
}

function base64Url(value) {
  return Buffer.from(value, 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function encodeCursor(order, status = null) {
  return base64Url(JSON.stringify({
    version: 1,
    updatedAt: order.updatedAt,
    id: order._id,
    status: status || null
  }));
}

function decodeCursor(value, status, BusinessError) {
  if (value === undefined || value === null || value === '') return null;
  const invalid = () => new BusinessError('INVALID_CURSOR', 'cursor is invalid');
  if (typeof value !== 'string' || value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) throw invalid();
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
    const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || parsed.version !== 1 || !Number.isFinite(parsed.updatedAt)
      || typeof parsed.id !== 'string' || parsed.id.length < 1 || parsed.id.length > 64
      || (parsed.status !== null && !STAFF_ORDER_STATUSES.includes(parsed.status))
      || parsed.status !== (status || null)
      || encodeCursor({ updatedAt: parsed.updatedAt, _id: parsed.id }, parsed.status) !== value) {
      throw invalid();
    }
    return { updatedAt: parsed.updatedAt, _id: parsed.id };
  } catch (error) {
    if (error instanceof BusinessError && error.code === 'INVALID_CURSOR') throw error;
    throw invalid();
  }
}

function safeScheduleSlot(slot) {
  if (!slot || typeof slot !== 'object') return null;
  return {
    id: slot.id || null,
    label: slot.label || null,
    startAt: Number.isFinite(slot.startAt) ? slot.startAt : null,
    endAt: Number.isFinite(slot.endAt) ? slot.endAt : null
  };
}

function itemSummary(items) {
  const safeItems = Array.isArray(items) ? items : [];
  if (!safeItems.length) return '';
  const first = safeItems[0];
  const quantity = Number.isSafeInteger(first.quantity) ? first.quantity : 0;
  return `${first.name || '商品'} × ${quantity}${safeItems.length > 1 ? ` 等 ${safeItems.length} 件商品` : ''}`;
}

function staffOrderSummary(order) {
  return {
    orderId: order._id,
    fulfillmentType: order.fulfillmentType,
    totalPriceCents: order.totalPriceCents,
    itemSummary: itemSummary(order.items),
    status: order.status,
    refundStatus: order.refundStatus || 'NONE',
    fulfillmentPaused: Boolean(order.fulfillmentPaused),
    version: Number.isSafeInteger(order.version) ? order.version : 0,
    scheduleSlot: safeScheduleSlot(order.scheduleSlot),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt
  };
}

function staffOrderItem(item) {
  return {
    goodsId: item.goodsId,
    name: item.name,
    spec: item.spec && typeof item.spec === 'object' ? { ...item.spec } : null,
    specText: item.specText || '',
    unitPriceCents: item.unitPriceCents,
    quantity: item.quantity,
    imageUrl: item.imageUrl || ''
  };
}

function staffOrderDetail(order, fullAddress) {
  const address = order.fulfillmentType === 'DELIVERY' && order.addressSnapshot
    ? order.addressSnapshot
    : null;
  const store = order.storeSnapshot && typeof order.storeSnapshot === 'object'
    ? { name: order.storeSnapshot.name || '', address: order.storeSnapshot.address || '' }
    : null;
  return {
    ...staffOrderSummary(order),
    items: (Array.isArray(order.items) ? order.items : []).map(staffOrderItem),
    store,
    receiver: address ? {
      name: address.name || '',
      phone: address.phone || '',
      formattedAddress: fullAddress(address)
    } : null
  };
}

module.exports = {
  FORBIDDEN_IDENTITY_FIELDS,
  STAFF_ORDER_STATUSES,
  STAFF_ROLES,
  decodeCursor,
  encodeCursor,
  forbiddenIdentityFields,
  normalizePageSize,
  normalizeStatus,
  staffOrderDetail,
  staffOrderSummary
};
