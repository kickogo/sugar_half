'use strict';

const { normalizeGoods } = require('./catalog-core');

class GoodsDetailError extends Error {
  constructor(code, message) { super(message); this.name = 'GoodsDetailError'; this.code = code; }
}

function validateGoodsId(value) {
  if (typeof value !== 'string' || value !== value.trim() || value.length < 1 || value.length > 64 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new GoodsDetailError('INVALID_ARGUMENT', '商品 ID 无效');
  }
  return value;
}

function normalizeDetail(row) {
  const item = normalizeGoods(row);
  return {
    ...item,
    detailImageUrls: Array.isArray(row.detailImageUrls)
      ? row.detailImageUrls.filter(value => typeof value === 'string' && value).slice(0, 2)
      : []
  };
}

module.exports = { GoodsDetailError, normalizeDetail, validateGoodsId };
