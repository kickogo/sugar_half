'use strict';
const { callCloud } = require('./cloud');

const MESSAGES = Object.freeze({
  UNAUTHENTICATED: '无法获取当前用户信息，请稍后重试',
  INVALID_ARGUMENT: '请检查收货地址后重试',
  INVALID_PHONE: '请输入有效的中国大陆手机号',
  ADDRESS_NOT_FOUND: '地址不存在或已删除',
  ADDRESS_LIMIT_EXCEEDED: '最多保存 10 个收货地址',
  VERSION_CONFLICT: '地址已被更新，请刷新后重试',
  FORBIDDEN_ACTION: '暂时无法完成该操作',
  INTERNAL_ERROR: '地址服务暂时不可用，请稍后重试',
  RESPONSE_INVALID: '地址服务返回异常，请稍后重试'
});

function serviceError(code, message) {
  const resolvedCode = Object.prototype.hasOwnProperty.call(MESSAGES, code) ? code : 'INTERNAL_ERROR';
  const error = new Error(MESSAGES[resolvedCode] || message || MESSAGES.INTERNAL_ERROR);
  error.code = resolvedCode;
  return error;
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeAddress(value) {
  if (!isObject(value) || typeof value._id !== 'string' || !Number.isSafeInteger(value.version)) {
    throw serviceError('RESPONSE_INVALID');
  }
  const fields = ['name', 'phone', 'province', 'city', 'district', 'street', 'detail'];
  if (!fields.every(field => typeof value[field] === 'string')) throw serviceError('RESPONSE_INVALID');
  return {
    ...value,
    isDefault: value.isDefault === true,
    regionText: [value.province, value.city, value.district, value.street].filter(Boolean).join(' ')
  };
}

function call(action, data = {}, client) {
  const runtime = client || wx;
  if (!runtime || !runtime.cloud || typeof runtime.cloud.callFunction !== 'function') {
    return Promise.reject(serviceError('INTERNAL_ERROR'));
  }
  return callCloud(runtime, 'addressService', { action, ...data }).then(response => {
    const result = response && response.result;
    if (!result || result.success !== true) {
      throw serviceError(result && result.code, result && result.errMsg);
    }
    if (!isObject(result.data)) throw serviceError('RESPONSE_INVALID');
    return result.data;
  }).catch(error => {
    if (error && Object.prototype.hasOwnProperty.call(MESSAGES, error.code)) throw error;
    throw serviceError('INTERNAL_ERROR');
  });
}

async function list(options = {}) {
  const data = await call('list', {}, options.client);
  if (!Array.isArray(data.addresses)) throw serviceError('RESPONSE_INVALID');
  return data.addresses.map(normalizeAddress);
}

async function get(addressId, options = {}) {
  const data = await call('get', { addressId }, options.client);
  return normalizeAddress(data.address);
}

async function create(address, isDefault, options = {}) {
  const data = await call('create', { address, isDefault: isDefault === true }, options.client);
  return normalizeAddress(data.address);
}

async function update(addressId, expectedVersion, address, isDefault, options = {}) {
  const data = await call('update', { addressId, expectedVersion, address, isDefault: isDefault === true }, options.client);
  return normalizeAddress(data.address);
}

async function remove(addressId, expectedVersion, options = {}) {
  return call('remove', { addressId, expectedVersion }, options.client);
}

async function setDefault(addressId, expectedVersion, options = {}) {
  const data = await call('setDefault', { addressId, expectedVersion }, options.client);
  return normalizeAddress(data.address);
}

module.exports = { MESSAGES, create, get, list, remove, setDefault, update };
