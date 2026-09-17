'use strict';

const crypto = require('crypto');

const STORE = Object.freeze({
  name: 'Tosweet 甜序蛋糕（木渎花样城店）',
  address: '苏州市吴中区木渎镇花样城',
  timezone: 'Asia/Shanghai',
  configVersion: 'mudu-2026-08-25'
});
const FULFILLMENT_TYPES = Object.freeze(['STORE_PICKUP', 'DELIVERY']);
const TERMINAL_STATUSES = Object.freeze(['CANCELLED', 'FINISHED']);
const REFUND_PAUSED_STATUSES = Object.freeze(['REQUESTED', 'PROCESSING', 'FAILED']);
const MAX_ROUTE_METERS = 30000;
const DELIVERY_RATE_CENTS = 300;
const PAYMENT_TTL_MS = 30 * 60 * 1000;
const ADVANCE_MS = 24 * 60 * 60 * 1000;
const SLOT_DAYS = 14;

class BusinessError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BusinessError';
    this.code = code;
  }
}

function assertString(value, field, min, max) {
  if (typeof value !== 'string' || value !== value.trim() || value.length < min || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new BusinessError('INVALID_ARGUMENT', `${field}无效`);
  }
  return value;
}

function validateId(value, field) {
  return assertString(value, field, 1, 64);
}

function validateRequestId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{12,64}$/.test(value)) {
    throw new BusinessError('INVALID_REQUEST_ID', '结算请求标识无效');
  }
  return value;
}

function encodeOrderCursor(order) {
  return Buffer.from(JSON.stringify([order.createdAt, order._id]), 'utf8')
    .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeOrderCursor(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 256 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new BusinessError('INVALID_QUERY', '订单游标无效');
  }
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
    const decoded = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    if (!Array.isArray(decoded) || decoded.length !== 2 || !Number.isFinite(decoded[0])
      || typeof decoded[1] !== 'string' || decoded[1].length < 1 || decoded[1].length > 64) throw new Error('shape');
    return { createdAt: decoded[0], _id: decoded[1] };
  } catch (_) {
    throw new BusinessError('INVALID_QUERY', '订单游标无效');
  }
}

function normalizePageSize(value) {
  if (value === undefined || value === null) return 10;
  if (!Number.isInteger(value) || value < 1 || value > 20) throw new BusinessError('INVALID_QUERY', '订单分页大小无效');
  return value;
}

function normalizeAddress(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BusinessError('INVALID_ADDRESS', '请填写完整配送地址');
  }
  const address = {
    name: assertString(input.name, '收货人', 1, 40),
    phone: assertString(input.phone, '手机号', 11, 20),
    province: assertString(input.province, '省份', 1, 30),
    city: assertString(input.city, '城市', 1, 30),
    district: assertString(input.district, '区县', 1, 30),
    street: input.street === undefined || input.street === null || input.street === ''
      ? ''
      : assertString(input.street, '街道', 1, 60),
    detail: assertString(input.detail, '详细地址', 2, 120)
  };
  if (!/^1[3-9]\d{9}$/.test(address.phone)) {
    throw new BusinessError('INVALID_PHONE', '请输入有效的中国大陆手机号');
  }
  return address;
}

function fullAddress(address) {
  return [address.province, address.city, address.district, address.street, address.detail].filter(Boolean).join('');
}

function chinaParts(timestamp) {
  const shifted = new Date(timestamp + 8 * 60 * 60 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    date: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes()
  };
}

function chinaTimestamp(year, month, date, hour, minute = 0) {
  return Date.UTC(year, month, date, hour - 8, minute, 0, 0);
}

function slotId(timestamp) {
  const p = chinaParts(timestamp);
  const pad = value => String(value).padStart(2, '0');
  return `${p.year}-${pad(p.month + 1)}-${pad(p.date)}T${pad(p.hour)}:${pad(p.minute)}+08:00`;
}

function clock(totalMinutes) {
  const pad = value => String(value).padStart(2, '0');
  return `${pad(Math.floor(totalMinutes / 60))}:${pad(totalMinutes % 60)}`;
}

function timeMinutes(value) {
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

function generateSlots(now, days = SLOT_DAYS, config = {}) {
  const minStart = now + (Number.isSafeInteger(config.minAdvanceHours) ? config.minAdvanceHours * 60 * 60 * 1000 : ADVANCE_MS);
  const hours = config.businessHours || { open: '09:00', close: '21:00' };
  const openMinute = timeMinutes(hours.open);
  const closeMinute = timeMinutes(hours.close);
  const slotsPerDay = Math.max(1, Math.floor((closeMinute - openMinute) / 60));
  const base = chinaParts(now);
  const result = [];
  const scanDays = days + Math.ceil(Math.max(0, Number(config.minAdvanceHours) || 0) / 24) + 2;
  for (let day = 0; day < scanDays; day += 1) {
    for (let minute = openMinute; minute + 60 <= closeMinute; minute += 60) {
      const startAt = chinaTimestamp(base.year, base.month, base.date + day, Math.floor(minute / 60), minute % 60);
      if (startAt < minStart) continue;
      result.push({
        id: slotId(startAt),
        startAt,
        endAt: startAt + 60 * 60 * 1000,
        timezone: STORE.timezone,
        label: `${slotId(startAt).slice(0, 10)} ${clock(minute)}-${clock(minute + 60)}`
      });
      if (result.length >= days * slotsPerDay) return result;
    }
  }
  return result;
}

function validateSlot(input, now, config) {
  if (!input || typeof input !== 'object' || typeof input.id !== 'string') {
    throw new BusinessError('INVALID_SLOT', '请选择有效预约时段');
  }
  const matched = generateSlots(now, SLOT_DAYS, config).find(slot => slot.id === input.id);
  if (!matched) throw new BusinessError('INVALID_SLOT', '预约时段已失效，请重新选择');
  return matched;
}

function deliveryFee(distanceMeters, config = {}) {
  if (!Number.isSafeInteger(distanceMeters) || distanceMeters < 1) {
    throw new BusinessError('ROUTE_UNAVAILABLE', '暂时无法获取有效驾车距离');
  }
  const maxMeters = Number.isSafeInteger(config.deliveryRadiusMeters) ? config.deliveryRadiusMeters : MAX_ROUTE_METERS;
  const rate = Number.isSafeInteger(config.deliveryRateCentsPerStartedKm) ? config.deliveryRateCentsPerStartedKm : DELIVERY_RATE_CENTS;
  if (distanceMeters > maxMeters) {
    throw new BusinessError('OUT_OF_DELIVERY_RANGE', '驾车距离超过门店配送范围');
  }
  const roundedKilometers = Math.ceil(distanceMeters / 1000);
  return { distanceMeters, roundedKilometers, deliveryFeeCents: roundedKilometers * rate };
}

function mainPath(fulfillmentType) {
  return fulfillmentType === 'DELIVERY'
    ? ['PENDING_PAY', 'PAID', 'BAKING', 'SHIPPING', 'FINISHED']
    : ['PENDING_PAY', 'PAID', 'BAKING', 'READY_FOR_PICKUP', 'FINISHED'];
}

function nextStatus(order, action) {
  const status = order.status;
  if (action === 'cancel' && status === 'PENDING_PAY') return 'CANCELLED';
  if (action === 'expire' && status === 'PENDING_PAY') return 'CANCELLED';
  if (action === 'advance') {
    const path = mainPath(order.fulfillmentType);
    const index = path.indexOf(status);
    if (index >= 1 && index < path.length - 1) return path[index + 1];
  }
  throw new BusinessError('INVALID_ORDER_TRANSITION', '当前订单状态不允许此操作');
}

function allowedActions(order, now) {
  if (order.status === 'PENDING_PAY') {
    return now >= order.expiresAt ? [] : ['startPayment', 'cancel'];
  }
  if (['PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED'].includes(order.status)
    && (order.refundStatus || 'NONE') === 'NONE') return ['requestRefund'];
  return [];
}

function deterministicId(prefix, ...parts) {
  const digest = crypto.createHash('sha256').update(parts.join(':')).digest('hex');
  return `${prefix}_${digest.slice(0, 24)}`;
}

function orderDocumentId(openid, requestId) {
  return deterministicId('ord', openid, requestId);
}

function eventDocumentId(orderId, eventId) {
  return deterministicId('evt', orderId, eventId);
}

function validStoreCoordinates(env) {
  if (typeof env.STORE_LATITUDE !== 'string' || env.STORE_LATITUDE.trim() === ''
    || typeof env.STORE_LONGITUDE !== 'string' || env.STORE_LONGITUDE.trim() === '') return false;
  const latitude = Number(env.STORE_LATITUDE);
  const longitude = Number(env.STORE_LONGITUDE);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function publicCapabilities(env, storeConfig = {}) {
  const routeMode = env.ROUTE_ADAPTER === 'tencent' ? 'tencent' : 'test';
  const requestedPaymentMode = ['test', 'production'].includes(env.WECHAT_PAY_MODE)
    ? env.WECHAT_PAY_MODE
    : 'disabled';
  const paymentFeatureEnabled = env.FEATURE_PAYMENT_ENABLED === 'true';
  const productionFields = [
    'WECHAT_PAY_APP_ID', 'WECHAT_PAY_MCH_ID', 'WECHAT_PAY_MCH_CERT_SERIAL_NO',
    'WECHAT_PAY_MCH_PRIVATE_KEY_REF', 'WECHAT_PAY_API_V3_KEY_REF',
    'WECHAT_PAY_PUBLIC_KEY_ID', 'WECHAT_PAY_PUBLIC_KEY_REF', 'WECHAT_PAY_NOTIFY_URL'
  ];
  const productionConfigured = requestedPaymentMode !== 'production'
    || (env.WECHAT_PAY_VERIFY_MODE === 'public_key'
      && productionFields.every(name => typeof env[name] === 'string' && env[name].trim() && !env[name].startsWith('TODO_')));
  const paymentAvailable = paymentFeatureEnabled
    && requestedPaymentMode !== 'disabled'
    && productionConfigured;
  return {
    paymentMode: paymentAvailable ? requestedPaymentMode : 'disabled',
    paymentAvailable,
    notificationMode: 'test',
    routeMode,
    testPayment: paymentAvailable && requestedPaymentMode === 'test',
    testNotification: true,
    testDistance: routeMode === 'test',
    deliveryAvailable: storeConfig.deliveryEnabled !== false && (routeMode === 'test' || Boolean(env.TENCENT_MAP_KEY && (storeConfig.coordinates || validStoreCoordinates(env))))
  };
}

function normalizeLegacyOrder(order, now) {
  const legacyRefund = order.status === 'REFUND_REQUESTED';
  const previousStatus = legacyRefund && Array.isArray(order.statusHistory)
    ? [...order.statusHistory].reverse().find(item => item && item.to === 'REFUND_REQUESTED'
      && ['PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED'].includes(item.from))
    : null;
  const deliveryFeeCents = Number.isSafeInteger(order.deliveryFeeCents) ? order.deliveryFeeCents : 0;
  const legacyTotalCents = Number.isSafeInteger(order.totalPriceCents)
    ? order.totalPriceCents
    : Math.round((Number(order.totalPrice) || 0) * 100);
  const subtotalCents = Number.isSafeInteger(order.subtotalCents)
    ? order.subtotalCents
    : Math.max(0, legacyTotalCents - deliveryFeeCents);
  const totalPriceCents = Number.isSafeInteger(order.totalPriceCents) ? order.totalPriceCents : subtotalCents + deliveryFeeCents;
  return {
    ...order,
    status: previousStatus ? previousStatus.from : order.status,
    refundStatus: order.refundStatus || (legacyRefund ? 'REQUESTED' : 'NONE'),
    refundId: order.refundId || null,
    fulfillmentPaused: REFUND_PAUSED_STATUSES.includes(order.refundStatus || (legacyRefund ? 'REQUESTED' : 'NONE')),
    subtotalCents,
    deliveryFeeCents,
    totalPriceCents,
    totalPrice: totalPriceCents / 100,
    fulfillmentType: FULFILLMENT_TYPES.includes(order.fulfillmentType) ? order.fulfillmentType : 'STORE_PICKUP',
    storeSnapshot: order.storeSnapshot || { ...STORE, coordinates: null },
    addressSnapshot: order.addressSnapshot || order.address || null,
    scheduleSlot: order.scheduleSlot || null,
    statusHistory: Array.isArray(order.statusHistory) ? order.statusHistory : [],
    version: Number.isSafeInteger(order.version) ? order.version : 0,
    expiresAt: Number.isFinite(order.expiresAt) ? order.expiresAt : (order.createdAt || now) + PAYMENT_TTL_MS,
    allowedActions: allowedActions({ ...order, expiresAt: Number.isFinite(order.expiresAt) ? order.expiresAt : (order.createdAt || now) + PAYMENT_TTL_MS }, now),
    legacy: !order.storeSnapshot || !order.scheduleSlot
  };
}

module.exports = {
  ADVANCE_MS,
  BusinessError,
  DELIVERY_RATE_CENTS,
  FULFILLMENT_TYPES,
  MAX_ROUTE_METERS,
  PAYMENT_TTL_MS,
  REFUND_PAUSED_STATUSES,
  STORE,
  TERMINAL_STATUSES,
  allowedActions,
  deliveryFee,
  decodeOrderCursor,
  deterministicId,
  eventDocumentId,
  encodeOrderCursor,
  fullAddress,
  generateSlots,
  mainPath,
  nextStatus,
  normalizeAddress,
  normalizeLegacyOrder,
  normalizePageSize,
  orderDocumentId,
  publicCapabilities,
  validateId,
  validateRequestId,
  validateSlot,
  validStoreCoordinates
};
