'use strict';
const { callCloud } = require('./cloud');
const { MAX_RULES, MAX_LIMIT, normalizePairings } = require('../utils/cart-pairings');

const MESSAGES = {
  UNAUTHENTICATED: '登录状态已失效，请重新进入',
  STAFF_FORBIDDEN: '你没有商品管理权限', INVALID_ARGUMENT: '提交内容无效', INVALID_PRODUCT: '商品信息不完整',
  INVALID_SPEC: '商品规格无效', INVALID_PRICE: '商品价格无效', INVALID_IMAGE: '商品图片无效',
  GOODS_NOT_FOUND: '商品不存在', VERSION_CONFLICT: '商品已被其他管理员修改，请刷新后重试',
  PRODUCT_NOT_PUBLISHABLE: '商品信息不完整，暂时不能上架', INVALID_CURSOR: '列表已更新，请重新刷新',
  SERVICE_ERROR: '商品管理服务暂时不可用，请稍后重试'
};

function serviceError(code, fallback) { const error = new Error(MESSAGES[code] || fallback || '商品管理服务暂时不可用'); error.code = code; return error; }
function call(data) {
  return callCloud(wx, 'catalogAdminService', data).then(response => {
    const result = response && response.result;
    if (!result || result.success !== true) throw serviceError(result && result.code, result && result.errMsg);
    return result.data;
  }).catch(error => { throw error && error.code ? error : serviceError('SERVICE_ERROR'); });
}

function pairingSnapshot(data) {
  const { version, config, names } = data || {};
  if (!Number.isSafeInteger(version) || version < 0 || !config ||
      !names || typeof names !== 'object' || Array.isArray(names)) {
    throw serviceError('INVALID_PAIRINGS_RESPONSE', '推荐设置读取异常，请重新加载');
  }
  return { version, config: normalizePairings(config), names };
}

module.exports = {
  MAX_RULES, MAX_LIMIT,
  getPairings() { return call({ action: 'getPairings' }).then(pairingSnapshot); },
  savePairings(expectedVersion, config) {
    return call({ action: 'savePairings', expectedVersion, config: normalizePairings(config) }).then(pairingSnapshot);
  },
  list(options = {}) { return call({ action: 'list', status: options.status, category: options.category, keyword: options.keyword, cursor: options.cursor, pageSize: options.pageSize || 20 }); },
  get(goodsId) { return call({ action: 'get', goodsId }); },
  create(product) { return call({ action: 'create', product }); },
  update(goodsId, expectedVersion, product) { return call({ action: 'update', goodsId, expectedVersion, product }); },
  batch(jobs) { return call({ action:'batch',jobs }); },
  setStatus(goodsId, expectedVersion, status) { return call({ action: 'setStatus', goodsId, expectedVersion, status }); },
  isAccessError(error) { return Boolean(error) && (error.code === 'STAFF_FORBIDDEN' || error.code === 'UNAUTHENTICATED'); }
};
