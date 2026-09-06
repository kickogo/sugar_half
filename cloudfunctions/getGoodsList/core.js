'use strict';

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_QUERY_LENGTH = 40;
const SPEC_KEYS = ['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'];
const PRICED_SPEC_KEYS = new Set(['size', 'packaging', 'cream']);

class CatalogError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CatalogError';
    this.code = code;
  }
}

function toCents(value, legacyValue) {
  const cents = Number.isSafeInteger(value) ? value : legacyValue * 100;
  if (!Number.isSafeInteger(cents) || cents < 0) throw new CatalogError('GOODS_UNAVAILABLE', '商品价格无效');
  return cents;
}

function normalizePricedOption(option) {
  if (!option || typeof option !== 'object' || Array.isArray(option) ||
      Object.keys(option).some(key => !['name', 'priceDeltaCents', 'price'].includes(key)) ||
      typeof option.name !== 'string' || !option.name) throw new CatalogError('GOODS_UNAVAILABLE', '商品规格无效');
  const priceDeltaCents = toCents(option.priceDeltaCents, option.price || 0);
  return { name: option.name, priceDeltaCents, price: priceDeltaCents / 100 };
}

function normalizeSpecConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  const actualKeys = Object.keys(config).sort();
  const expectedKeys = [...SPEC_KEYS].sort();
  if (actualKeys.length !== expectedKeys.length || actualKeys.some((key, index) => key !== expectedKeys[index])) return null;
  const result = {};
  for (const key of SPEC_KEYS) {
    if (!Array.isArray(config[key]) || config[key].length === 0) return null;
    result[key] = [];
    const seen = new Set();
    for (const option of config[key]) {
      if (PRICED_SPEC_KEYS.has(key)) {
        try {
          const normalized = normalizePricedOption(option);
          if (seen.has(normalized.name)) return null;
          seen.add(normalized.name);
          result[key].push(normalized);
        } catch (_) {
          return null;
        }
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
  if (!item || typeof item._id !== 'string' || typeof item.name !== 'string') {
    throw new CatalogError('GOODS_UNAVAILABLE', '商品数据无效');
  }
  const priceCents = toCents(item.priceCents, item.price);
  return {
    goodsId: item._id,
    name: item.name,
    priceCents,
    price: priceCents / 100,
    priceText: (priceCents / 100).toFixed(2),
    imageUrl: item.imageUrl || '',
    desc: item.desc || '',
    stampText: item.stampText || '',
    category: item.category || '',
    specConfig: normalizeSpecConfig(item.specConfig),
    isRecommend: item.isRecommend === true,
    buyCount: Number.isFinite(item.buyCount) ? item.buyCount : 0,
    createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0
  };
}

function parseQuery(event = {}) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new CatalogError('INVALID_QUERY', '查询条件无效');
  }
  if (event.category != null && typeof event.category !== 'string') {
    throw new CatalogError('INVALID_QUERY', '查询条件无效');
  }
  if (event.keyword != null && typeof event.keyword !== 'string') {
    throw new CatalogError('INVALID_QUERY', '查询条件无效');
  }
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const category = clean(event.category);
  const keyword = clean(event.keyword);
  if (
    (event.category != null && !category) ||
    (category && !/^[A-Za-z0-9_-]+$/.test(category)) ||
    category.length > MAX_QUERY_LENGTH ||
    keyword.length > MAX_QUERY_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(keyword)
  ) {
    throw new CatalogError('INVALID_QUERY', '查询条件无效');
  }
  const pageSize = event.pageSize == null ? DEFAULT_PAGE_SIZE : event.pageSize;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new CatalogError('INVALID_QUERY', `pageSize 必须为 1-${MAX_PAGE_SIZE} 的整数`);
  }
  return { category, keyword: keyword.toLowerCase(), cursor: decodeCursor(event.cursor), pageSize };
}

function encodeCursor(item) {
  return Buffer.from(JSON.stringify({ b: item.buyCount || 0, id: item._id }), 'utf8').toString('base64');
}

function decodeCursor(value) {
  if (value == null || value === '') return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
    if (!Number.isFinite(parsed.b) || typeof parsed.id !== 'string' || !parsed.id) throw new Error();
    return { buyCount: parsed.b, goodsId: parsed.id };
  } catch (_) {
    throw new CatalogError('INVALID_CURSOR', '分页位置已失效，请重新加载');
  }
}

module.exports = { CatalogError, encodeCursor, normalizeGoods, normalizeSpecConfig, parseQuery, toCents };
