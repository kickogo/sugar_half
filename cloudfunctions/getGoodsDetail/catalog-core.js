'use strict';

const SPEC_KEYS = ['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'];
const PRICED_SPEC_KEYS = new Set(['size', 'packaging', 'cream']);

class CatalogError extends Error {
  constructor(code, message) { super(message); this.name = 'CatalogError'; this.code = code; }
}

function toCents(value, legacyValue) {
  const cents = Number.isSafeInteger(value) ? value : legacyValue * 100;
  if (!Number.isSafeInteger(cents) || cents < 0) throw new CatalogError('GOODS_UNAVAILABLE', '商品价格无效');
  return cents;
}

function normalizeSpecConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  const actualKeys = Object.keys(config).sort();
  const expectedKeys = [...SPEC_KEYS].sort();
  if (actualKeys.length !== expectedKeys.length || actualKeys.some((key, index) => key !== expectedKeys[index])) return null;
  const result = {};
  for (const key of SPEC_KEYS) {
    if (!Array.isArray(config[key]) || !config[key].length) return null;
    const seen = new Set();
    result[key] = [];
    for (const option of config[key]) {
      if (PRICED_SPEC_KEYS.has(key)) {
        if (!option || typeof option !== 'object' || Array.isArray(option) ||
            Object.keys(option).some(field => !['name', 'priceDeltaCents', 'price'].includes(field)) ||
            typeof option.name !== 'string' || !option.name || seen.has(option.name)) return null;
        const priceDeltaCents = toCents(option.priceDeltaCents, option.price || 0);
        seen.add(option.name);
        result[key].push({ name: option.name, priceDeltaCents, price: priceDeltaCents / 100 });
      } else {
        if (typeof option !== 'string' || !option || seen.has(option)) return null;
        seen.add(option);
        result[key].push(option);
      }
    }
  }
  return result;
}

function normalizeGoods(item) {
  if (!item || typeof item._id !== 'string' || typeof item.name !== 'string') throw new CatalogError('GOODS_UNAVAILABLE', '商品数据无效');
  const priceCents = toCents(item.priceCents, item.price);
  const specConfig = normalizeSpecConfig(item.specConfig);
  if (!specConfig) throw new CatalogError('GOODS_UNAVAILABLE', '商品规格无效');
  return {
    goodsId: item._id, name: item.name, priceCents, price: priceCents / 100,
    priceText: (priceCents / 100).toFixed(2), imageUrl: item.imageUrl || '', desc: item.desc || '',
    stampText: item.stampText || '', category: item.category || '', specConfig,
    isRecommend: item.isRecommend === true, buyCount: Number.isFinite(item.buyCount) ? item.buyCount : 0,
    createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0
  };
}

module.exports = { CatalogError, normalizeGoods, normalizeSpecConfig, toCents };
