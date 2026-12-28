'use strict';
const { callCloud } = require('./cloud');

const ERROR_MESSAGES = Object.freeze({
  STAFF_FORBIDDEN: '你没有运营工作台权限',
  STAFF_DISABLED: '运营工作台暂未开放',
  REFUND_FORBIDDEN: '你没有管理员退款处理权限',
  STAFF_ORDER_NOT_FOUND: '订单不存在或已不可访问',
  STAFF_ORDER_STATE_CONFLICT: '订单状态已变化，请刷新后重试',
  REFUND_DISABLED: '退款功能暂不可用',
  REFUND_CONFIG_INVALID: '退款服务配置异常，请联系管理员',
  REFUND_STATE_CONFLICT: '退款状态已变化，请刷新后重试',
  REFUND_NOT_ELIGIBLE: '当前订单不符合退款条件',
  REFUND_ALREADY_EXISTS: '该订单已有退款申请',
  REFUND_WINDOW_EXPIRED: '该订单已超过退款时限',
  REFUND_FACT_MISMATCH: '退款信息需要人工核对',
  REFUND_PROVIDER_ERROR: '支付平台退款服务异常，请稍后重试',
  REFUND_RESPONSE_INVALID: '支付平台返回异常，请稍后重试',
  REFUND_SIGNATURE_INVALID: '支付平台响应校验失败，请稍后重试',
  REFUND_TIMESTAMP_INVALID: '支付平台响应已过期，请稍后重试',
  INVALID_CURSOR: '列表已更新，请重新刷新',
  INVALID_ARGUMENT: '提交内容无效，请检查后重试',
  STAFF_RESPONSE_INVALID: '服务返回了无效数据，请稍后重试',
  STAFF_SERVICE_ERROR: '运营服务暂时不可用，请稍后重试'
});

function serviceError(code, fallbackMessage) {
  const error = new Error(ERROR_MESSAGES[code] || fallbackMessage || ERROR_MESSAGES.STAFF_SERVICE_ERROR);
  error.code = code;
  return error;
}

function normalizeError(error) {
  if (error && typeof error.code === 'string' && ERROR_MESSAGES[error.code]) {
    return serviceError(error.code);
  }
  return serviceError('STAFF_SERVICE_ERROR');
}

function call(client, data) {
  const runtime = client || wx;
  if (!runtime || !runtime.cloud || typeof runtime.cloud.callFunction !== 'function') {
    return Promise.reject(serviceError('STAFF_SERVICE_ERROR'));
  }
  return callCloud(runtime, 'orderService', data).then(response => {
    const result = response && response.result;
    if (!result || result.success !== true) {
      const code = result && typeof result.code === 'string' ? result.code : 'STAFF_SERVICE_ERROR';
      throw serviceError(code, result && result.errMsg);
    }
    return result.data;
  }).catch(error => {
    throw normalizeError(error);
  });
}

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertObject(value) {
  if (!plainObject(value)) throw serviceError('STAFF_RESPONSE_INVALID');
  return value;
}

function assertListResponse(value, field) {
  const data = assertObject(value);
  if (!Array.isArray(data[field]) || typeof data.hasMore !== 'boolean'
    || !data[field].every(plainObject)
    || !(data.nextCursor === null || data.nextCursor === undefined || typeof data.nextCursor === 'string')) {
    throw serviceError('STAFF_RESPONSE_INVALID');
  }
  return {
    [field]: data[field],
    hasMore: data.hasMore,
    nextCursor: data.nextCursor || null
  };
}

function requireText(value, field) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > 128) {
    throw serviceError('INVALID_ARGUMENT', `${field} is invalid`);
  }
  return value;
}

function optionalText(value, maxLength) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value !== value.trim() || Array.from(value).length > maxLength) {
    throw serviceError('INVALID_ARGUMENT');
  }
  return value;
}

function pageSize(value) {
  if (value === undefined || value === null) return undefined;
  if (!Number.isSafeInteger(value) || value < 1 || value > 50) throw serviceError('INVALID_ARGUMENT');
  return value;
}

function expectedVersion(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw serviceError('INVALID_ARGUMENT');
  return value;
}

function createRequestId(prefix = 'staff') {
  const safePrefix = typeof prefix === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(prefix) ? prefix : 'staff';
  return `${safePrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

async function getCapabilities(options = {}) {
  const data = assertObject(await call(options.client, { action: 'staff.capabilities' }));
  if (typeof data.staffEnabled !== 'boolean' || typeof data.canUseStaffWorkbench !== 'boolean'
    || ![null, 'admin', 'super_admin'].includes(data.role)
    || (data.canUseStaffWorkbench && (!data.staffEnabled || !['admin', 'super_admin'].includes(data.role)))
    || (data.role === null && data.staffEnabled)) {
    throw serviceError('STAFF_RESPONSE_INVALID');
  }
  return data;
}

async function listOrders(options = {}) {
  const data = { action: 'staff.orderList' };
  const status = optionalText(options.status, 32);
  const cursor = optionalText(options.cursor, 512);
  const size = pageSize(options.pageSize);
  if (status) data.status = status;
  if (cursor) data.cursor = cursor;
  if (size) data.pageSize = size;
  return assertListResponse(await call(options.client, data), 'orders');
}

async function getOrderDetail(options = {}) {
  const data = assertObject(await call(options.client, {
    action: 'staff.orderDetail',
    orderId: requireText(options.orderId, 'orderId')
  }));
  if (!plainObject(data.order)) throw serviceError('STAFF_RESPONSE_INVALID');
  return data.order;
}

async function advanceOrder(options = {}) {
  const data = assertObject(await call(options.client, {
    action: 'staff.orderAdvance',
    orderId: requireText(options.orderId, 'orderId'),
    requestId: requireText(options.requestId, 'requestId'),
    expectedVersion: expectedVersion(options.expectedVersion)
  }));
  if (!plainObject(data.order) || typeof data.idempotent !== 'boolean') {
    throw serviceError('STAFF_RESPONSE_INVALID');
  }
  return data;
}

async function listRefunds(options = {}) {
  const data = { action: 'refund.staffList' };
  const status = optionalText(options.status, 32);
  const cursor = optionalText(options.cursor, 256);
  const limit = pageSize(options.limit);
  if (status) data.status = status;
  if (cursor) data.cursor = cursor;
  if (limit) data.limit = limit;
  return assertListResponse(await call(options.client, data), 'refunds');
}

async function reviewRefund(options = {}) {
  if (!['approve', 'reject'].includes(options.decision)) throw serviceError('INVALID_ARGUMENT');
  const reason = optionalText(options.reason, 80);
  if (options.decision === 'reject' && !reason) throw serviceError('INVALID_ARGUMENT');
  const request = {
    action: 'refund.review',
    refundId: requireText(options.refundId, 'refundId'),
    decision: options.decision,
    requestId: requireText(options.requestId, 'requestId'),
    expectedVersion: expectedVersion(options.expectedVersion)
  };
  if (reason) request.reason = reason;
  const data = assertObject(await call(options.client, request));
  if (!plainObject(data.refund)) throw serviceError('STAFF_RESPONSE_INVALID');
  return data;
}

async function queryRefund(options = {}) {
  const data = assertObject(await call(options.client, {
    action: 'refund.query',
    refundId: requireText(options.refundId, 'refundId')
  }));
  if (!plainObject(data.refund)) throw serviceError('STAFF_RESPONSE_INVALID');
  return data;
}

async function retryRefund(options = {}) {
  const data = assertObject(await call(options.client, {
    action: 'refund.retry',
    refundId: requireText(options.refundId, 'refundId'),
    requestId: requireText(options.requestId, 'requestId'),
    expectedVersion: expectedVersion(options.expectedVersion)
  }));
  if (!plainObject(data.refund)) throw serviceError('STAFF_RESPONSE_INVALID');
  return data;
}

function isAccessError(error) {
  return Boolean(error) && ['STAFF_FORBIDDEN', 'STAFF_DISABLED', 'REFUND_FORBIDDEN'].includes(error.code);
}

function isConflictError(error) {
  return Boolean(error) && ['STAFF_ORDER_STATE_CONFLICT', 'REFUND_STATE_CONFLICT', 'INVALID_CURSOR'].includes(error.code);
}

module.exports = {
  ERROR_MESSAGES,
  advanceOrder,
  call,
  createRequestId,
  getCapabilities,
  getOrderDetail,
  isAccessError,
  isConflictError,
  listOrders,
  listRefunds,
  queryRefund,
  retryRefund,
  reviewRefund
};
