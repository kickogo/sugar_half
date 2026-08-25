'use strict';

const SPEC_KEYS = ['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'];
const PRICED_SPEC_KEYS = new Set(['size', 'packaging', 'cream']);

function cents(value, legacy) {
  const result = Number.isSafeInteger(value) ? value : Math.round(legacy * 100);
  if (!Number.isSafeInteger(result) || result < 0) throw new Error('invalid price');
  return result;
}

function normalizeOption(option) {
  if (!option || typeof option.name !== 'string' || !option.name) throw new Error('invalid option');
  const priceDeltaCents = cents(option.priceDeltaCents, option.price || 0);
  return { name: option.name, priceDeltaCents, price: priceDeltaCents / 100 };
}

function normalizeSpecConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  const result = {};
  for (const key of SPEC_KEYS) {
    const options = config[key];
    if (!Array.isArray(options) || options.length === 0) return null;
    result[key] = [];
    for (const option of options) {
      if (PRICED_SPEC_KEYS.has(key)) {
        try {
          result[key].push(normalizeOption(option));
        } catch (_) {
          return null;
        }
      } else {
        if (typeof option !== 'string' || !option) return null;
        result[key].push(option);
      }
    }
  }
  return result;
}

function normalizeGoods(item) {
  if (!item || typeof item._id !== 'string' || !item._id || typeof item.name !== 'string' || !item.name) {
    throw new Error('invalid goods');
  }
  const priceCents = cents(item.priceCents, item.price);
  return {
    goodsId: item._id, name: item.name, priceCents, price: priceCents / 100,
    priceText: (priceCents / 100).toFixed(2), imageUrl: item.imageUrl || '',
    desc: item.desc || '', stampText: item.stampText || '', category: item.category || '',
    specConfig: normalizeSpecConfig(item.specConfig), isRecommend: item.isRecommend === true
  };
}

module.exports = { normalizeGoods, normalizeSpecConfig };
