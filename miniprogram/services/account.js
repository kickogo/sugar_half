'use strict';
const { callCloud } = require('./cloud');

const MESSAGES = Object.freeze({
  UNAUTHENTICATED: '无法获取当前用户信息，请稍后重试',
  INVALID_ARGUMENT: '请检查个人资料后重试',
  FORBIDDEN_FIELD: '个人资料包含不可修改的内容',
  FORBIDDEN_ACTION: '暂时无法完成该操作',
  PHONE_AUTH_INVALID: '微信手机号授权已过期，请重新授权',
  PHONE_AUTH_UNAVAILABLE: '手机号验证暂不可用，请稍后重试',
  INTERNAL_ERROR: '账号服务暂时不可用，请稍后重试',
  RESPONSE_INVALID: '账号服务返回异常，请稍后重试'
});

const MEMBER_STATUSES = new Set(['NONE', 'ACTIVE', 'SUSPENDED', 'EXPIRED']);

function serviceError(code) {
  const resolvedCode = Object.prototype.hasOwnProperty.call(MESSAGES, code) ? code : 'INTERNAL_ERROR';
  const error = new Error(MESSAGES[resolvedCode]);
  error.code = resolvedCode;
  return error;
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeProfile(value) {
  if (!isObject(value) || typeof value.nickName !== 'string' || typeof value.avatarUrl !== 'string'
    || !MEMBER_STATUSES.has(value.memberStatus)
    || !Number.isSafeInteger(value.scores) || value.scores < 0) {
    throw serviceError('RESPONSE_INVALID');
  }
  return {
    nickName: value.nickName,
    avatarUrl: value.avatarUrl,
    gender: ['male', 'female'].includes(value.gender) ? value.gender : '',
    birthday: typeof value.birthday === 'string' ? value.birthday : '',
    birthdayCalendar: value.birthdayCalendar === 'lunar' ? 'lunar' : 'solar',
    region: typeof value.region === 'string' ? value.region : '',
    recommendations: value.recommendations === true,
    phoneMasked: typeof value.phoneMasked === 'string' ? value.phoneMasked : '',
    memberStatus: value.memberStatus,
    scores: value.scores
  };
}

function normalizeDeactivation(value) {
  if (value === null) return null;
  if (!isObject(value) || !['PENDING', 'PROCESSING', 'COMPLETED', 'REJECTED'].includes(value.status)
    || !Number.isFinite(value.requestedAt) || !Number.isFinite(value.updatedAt)) {
    throw serviceError('RESPONSE_INVALID');
  }
  return {
    status: value.status,
    requestedAt: value.requestedAt,
    updatedAt: value.updatedAt
  };
}

function call(action, data = {}, client) {
  const runtime = client || wx;
  if (!runtime || !runtime.cloud || typeof runtime.cloud.callFunction !== 'function') {
    return Promise.reject(serviceError('INTERNAL_ERROR'));
  }
  return callCloud(runtime, 'accountService', { ...data, action }).then(response => {
    const result = response && response.result;
    if (!result || result.success !== true) throw serviceError(result && result.code);
    if (!isObject(result.data)) throw serviceError('RESPONSE_INVALID');
    return result.data;
  }).catch(error => {
    if (error && Object.prototype.hasOwnProperty.call(MESSAGES, error.code)) throw error;
    throw serviceError('INTERNAL_ERROR');
  });
}

async function getProfile(options = {}) {
  const data = await call('getProfile', {}, options.client);
  return normalizeProfile(data.profile);
}

async function updateProfile(profile, options = {}) {
  const source = isObject(profile) ? profile : {};
  const payload = {};
  if (Object.prototype.hasOwnProperty.call(source, 'nickName')) payload.nickName = source.nickName;
  if (Object.prototype.hasOwnProperty.call(source, 'avatarUrl')) payload.avatarUrl = source.avatarUrl;
  for (const field of ['gender', 'birthday', 'birthdayCalendar', 'region', 'recommendations']) {
    if (Object.prototype.hasOwnProperty.call(source, field)) payload[field] = source[field];
  }
  const data = await call('updateProfile', payload, options.client);
  return normalizeProfile(data.profile);
}

async function bindPhone(code, options = {}) {
  const value = typeof code === 'string' ? code.trim() : '';
  if (!value || value.length > 512) throw serviceError('INVALID_ARGUMENT');
  const data = await call('bindPhone', { code: value }, options.client);
  return normalizeProfile(data.profile);
}

async function getDeactivation(options = {}) {
  const data = await call('getDeactivation', {}, options.client);
  return normalizeDeactivation(data.deactivation);
}

async function requestDeactivation(options = {}) {
  const data = await call('requestDeactivation', {}, options.client);
  return normalizeDeactivation(data.deactivation);
}

module.exports = { MESSAGES, bindPhone, getDeactivation, getProfile, requestDeactivation, updateProfile };
