'use strict';
const { callCloud } = require('./cloud');

const MESSAGES = { FORBIDDEN: '你没有管理员权限', STORE_CONFIG_CONFLICT: '配置已被其他管理员更新，请刷新后重试', INVALID_ARGUMENT: '配置内容无效', INTERNAL_ERROR: '门店配置服务暂时不可用' };
function error(code, message) { const value = new Error(MESSAGES[code] || message || MESSAGES.INTERNAL_ERROR); value.code = code; return value; }
function call(action, data = {}) {
  return callCloud(wx, 'storeConfigService', { action, ...data }).then(response => {
    const result = response && response.result;
    if (!result || result.success !== true) throw error(result && result.code || 'INTERNAL_ERROR', result && result.errMsg);
    return result.data;
  }).catch(cause => { throw cause && cause.code ? cause : error('INTERNAL_ERROR'); });
}
function config(data) {
  if (!data || !data.config || !Number.isSafeInteger(data.config.version)) throw error('INTERNAL_ERROR');
  return data.config;
}
module.exports = {
  getAdmin: () => call('getAdmin').then(config),
  getPublic: () => call('getPublic').then(config),
  update: (value, expectedVersion) => call('update', { config: value, expectedVersion }).then(config)
};
