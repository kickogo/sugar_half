'use strict';

const PUBLIC_MESSAGES = Object.freeze({
  INVALID_ARGUMENT: '请求参数无效',
  INVALID_CURSOR: '分页位置已失效，请重新加载',
  UNAUTHENTICATED: '请先登录',
  FORBIDDEN: '无权执行此操作',
  IDEMPOTENCY_CONFLICT: '请求编号已被用于其他操作',
  VERSION_CONFLICT: '数据已更新，请刷新后重试',
  CONFIG_DISABLED: '功能暂未开放',
  INTERNAL_ERROR: '服务暂时不可用'
});

class AppError extends Error {
  constructor(code, message, details) {
    super(message || code);
    this.name = 'AppError';
    this.code = typeof code === 'string' && code ? code : 'INTERNAL_ERROR';
    this.details = details;
  }
}

function success(data, extra) {
  const envelope = { success: true, data };
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return envelope;
  for (const [key, value] of Object.entries(extra)) {
    if (!['success', 'data', 'code', 'errMsg'].includes(key)) envelope[key] = value;
  }
  return envelope;
}

function failure(code) {
  const safeCode = Object.prototype.hasOwnProperty.call(PUBLIC_MESSAGES, code) ? code : 'INTERNAL_ERROR';
  return { success: false, code: safeCode, errMsg: PUBLIC_MESSAGES[safeCode] };
}

function fromError(error) {
  return error instanceof AppError ? failure(error.code) : failure('INTERNAL_ERROR');
}

module.exports = { AppError, PUBLIC_MESSAGES, success, failure, fromError };
