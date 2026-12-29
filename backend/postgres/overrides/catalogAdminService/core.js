'use strict';

const crypto = require('crypto');

const SPEC_KEYS = Object.freeze(['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream']);
const PRICED_SPEC_KEYS = new Set(['size', 'packaging', 'cream']);
const PRODUCT_FIELDS = Object.freeze(['name', 'priceCents', 'imageUrl', 'detailImageUrls', 'category', 'desc', 'isRecommend', 'specConfig', 'addonEnabled', 'addonPriceCents']);
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_PRICE_CENTS = 10000000;
const MAX_OPTION_PRICE_CENTS = 1000000;

class CatalogAdminError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CatalogAdminError';
    this.code = code;
  }
}

function fail(code, message) { throw new CatalogAdminError(code, message); }
function plainObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }

function cleanText(value, field, maxLength, required = true) {
  if (typeof value !== 'string') fail('INVALID_PRODUCT', `${field}格式无效`);
  const normalized = value.trim();
  if ((required && !normalized) || Array.from(normalized).length > maxLength || /[\u0000-\u001f\u007f]/.test(normalized)) {
    fail('INVALID_PRODUCT', `${field}格式无效`);
  }
  return normalized;
}

function validateGoodsId(value) {
  if (typeof value !== 'string' || value !== value.trim() || value.length < 1 || value.length > 64 || /[\u0000-\u001f\u007f]/.test(value)) {
    fail('INVALID_ARGUMENT', '商品 ID 无效');
  }
  return value;
}

function parseCloudFileId(value, envId) {
  if (typeof value !== 'string' || value !== value.trim() || value.length > 512) fail('INVALID_IMAGE', '商品图片无效');
  if (typeof envId !== 'string' || !envId.trim() || !/^[A-Za-z0-9_-]+$/.test(envId.trim())) {
    fail('INVALID_IMAGE', '无法确认当前云环境，暂不能保存商品图片');
  }
  const normalizedEnvId = envId.trim();
  const match = /^cloud:\/\/([^/\s]+)\/product-images\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/i.exec(value);
  const authority = match && match[1];
  if (authority !== normalizedEnvId + '.sugar-half-mp') fail('INVALID_IMAGE', '商品图片必须来自当前环境的商品图片目录');
  return value;
}

function normalizeSpecConfig(value) {
  if (!plainObject(value) || Object.keys(value).sort().join('|') !== [...SPEC_KEYS].sort().join('|')) {
    fail('INVALID_SPEC', '商品规格必须包含固定七项');
  }
  const result = {};
  for (const key of SPEC_KEYS) {
    const options = value[key];
    if (!Array.isArray(options) || options.length < 1 || options.length > 30) fail('INVALID_SPEC', `${key} 至少需要一个选项`);
    const names = new Set();
    result[key] = options.map(option => {
      if (PRICED_SPEC_KEYS.has(key)) {
        if (!plainObject(option) || Object.keys(option).some(field => !['name', 'priceDeltaCents'].includes(field))) {
          fail('INVALID_SPEC', `${key} 规格格式无效`);
        }
        const name = cleanText(option.name, `${key}名称`, 40);
        if (!Number.isSafeInteger(option.priceDeltaCents) || option.priceDeltaCents < 0 || option.priceDeltaCents > MAX_OPTION_PRICE_CENTS) {
          fail('INVALID_PRICE', `${key} 加价无效`);
        }
        if (names.has(name)) fail('INVALID_SPEC', `${key} 规格名称重复`);
        names.add(name);
        return { name, priceDeltaCents: option.priceDeltaCents };
      }
      const name = cleanText(option, `${key}名称`, 40);
      if (names.has(name)) fail('INVALID_SPEC', `${key} 规格名称重复`);
      names.add(name);
      return name;
    });
  }
  return result;
}

function normalizeProduct(value, options = {}) {
  if (!plainObject(value)) fail('INVALID_PRODUCT', '商品内容无效');
  // Older products and the on-shelf check omit both add-on fields.
  if (!Object.hasOwn(value, 'addonEnabled') && !Object.hasOwn(value, 'addonPriceCents')) {
    value = { ...value, addonEnabled: false, addonPriceCents: null };
  }
  const keys = Object.keys(value);
  const unknown = keys.filter(key => !PRODUCT_FIELDS.includes(key));
  if (unknown.length || PRODUCT_FIELDS.some(key => !Object.prototype.hasOwnProperty.call(value, key))) {
    fail('INVALID_PRODUCT', unknown.length ? `商品包含不可写字段：${unknown.join(',')}` : '商品字段不完整');
  }
  if (!Number.isSafeInteger(value.priceCents) || value.priceCents < 0 || value.priceCents > MAX_PRICE_CENTS) {
    fail('INVALID_PRICE', '商品基础价格必须是有效整数分');
  }
  if (typeof value.isRecommend !== 'boolean') fail('INVALID_PRODUCT', '推荐状态无效');
  if (!Array.isArray(value.detailImageUrls) || value.detailImageUrls.length > 2) fail('INVALID_IMAGE', '详情图最多两张');
  if (typeof value.addonEnabled !== 'boolean') fail('INVALID_PRODUCT', '加价购状态无效');
  if (value.addonPriceCents !== null && (!Number.isSafeInteger(value.addonPriceCents) || value.addonPriceCents < 0 || value.addonPriceCents >= value.priceCents)) fail('INVALID_PRICE', '加价购价格无效');
  if (value.addonEnabled && value.addonPriceCents === null) fail('INVALID_PRICE', '启用加价购后必须设置价格');
  const imageUrl = parseCloudFileId(value.imageUrl, options.envId);
  const detailImageUrls = value.detailImageUrls.map(item => parseCloudFileId(item, options.envId));
  if (new Set([imageUrl, ...detailImageUrls]).size !== 1 + detailImageUrls.length) fail('INVALID_IMAGE', '商品图片不能重复');
  const name = cleanText(value.name, '商品名称', 60);
  const desc = cleanText(value.desc, '商品描述', 500, false);
  const category = cleanText(value.category, '商品分类', 40);
  if (!/^[A-Za-z0-9_-]+$/.test(category)) fail('INVALID_PRODUCT', '商品分类无效');
  return {
    name,
    priceCents: value.priceCents,
    price: value.priceCents / 100,
    imageUrl,
    detailImageUrls,
    category,
    desc,
    isRecommend: value.isRecommend,
    addonEnabled: value.addonEnabled,
    addonPriceCents: value.addonPriceCents,
    searchText: `${name} ${desc}`.toLowerCase(),
    specConfig: normalizeSpecConfig(value.specConfig)
  };
}

function normalizeStoredProduct(row) {
  if (!plainObject(row)) fail('GOODS_NOT_FOUND', '商品不存在');
  const legacyPriceCents = Number.isFinite(row.price) ? row.price * 100 : NaN;
  const priceCents = Number.isSafeInteger(row.priceCents) && row.priceCents >= 0
    ? row.priceCents
    : legacyPriceCents;
  return {
    goodsId: row._id,
    name: row.name || '',
    priceCents: Number.isSafeInteger(priceCents) && priceCents >= 0 ? priceCents : null,
    imageUrl: row.imageUrl || '',
    detailImageUrls: Array.isArray(row.detailImageUrls) ? row.detailImageUrls.slice(0, 2) : [],
    category: row.category || '',
    desc: row.desc || '',
    isRecommend: row.isRecommend === true,
    addonEnabled: row.addonEnabled === true,
    addonPriceCents: Number.isSafeInteger(row.addonPriceCents) ? row.addonPriceCents : null,
    specConfig: row.specConfig,
    status: row.status === 1 ? 1 : 0,
    buyCount: Number.isSafeInteger(row.buyCount) && row.buyCount >= 0 ? row.buyCount : 0,
    version: Number.isSafeInteger(row.version) && row.version >= 0 ? row.version : 0,
    createdAt: Number.isFinite(row.createdAt) ? row.createdAt : 0,
    updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : 0
  };
}

function parseListInput(event = {}, secret = 'catalog-admin-v1') {
  const status = event.status == null || event.status === '' ? null : event.status;
  if (status !== null && status !== 0 && status !== 1) fail('INVALID_ARGUMENT', '上下架筛选无效');
  if (event.keyword != null && typeof event.keyword !== 'string') fail('INVALID_ARGUMENT', '搜索词无效');
  const keyword = String(event.keyword || '').trim().toLowerCase();
  if (keyword.length > 40 || /[\u0000-\u001f\u007f]/.test(keyword)) fail('INVALID_ARGUMENT', '搜索词无效');
  const pageSize = event.pageSize == null ? DEFAULT_PAGE_SIZE : event.pageSize;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) fail('INVALID_ARGUMENT', '分页大小无效');
  return { status, keyword, pageSize, cursor: decodeCursor(event.cursor, { status, keyword }, secret) };
}

function cursorSignature(encoded, secret) {
  return crypto.createHmac('sha256', secret).update(encoded).digest('base64url').slice(0, 24);
}

function encodeCursor(row, filters, secret = 'catalog-admin-v1') {
  const encoded = Buffer.from(JSON.stringify({ u: row.updatedAt || 0, i: row._id, s: filters.status, k: filters.keyword }), 'utf8').toString('base64url');
  return `${encoded}.${cursorSignature(encoded, secret)}`;
}

function decodeCursor(value, filters, secret = 'catalog-admin-v1') {
  if (value == null || value === '') return null;
  try {
    const [encoded, signature, extra] = String(value).split('.');
    if (!encoded || !signature || extra || signature !== cursorSignature(encoded, secret)) throw new Error();
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!Number.isFinite(parsed.u) || typeof parsed.i !== 'string' || !parsed.i || parsed.s !== filters.status || parsed.k !== filters.keyword) throw new Error();
    return { updatedAt: parsed.u, goodsId: parsed.i };
  } catch (_) {
    fail('INVALID_CURSOR', '列表已更新，请重新刷新');
  }
}

module.exports = {
  CatalogAdminError,
  PRODUCT_FIELDS,
  SPEC_KEYS,
  decodeCursor,
  encodeCursor,
  normalizeProduct,
  normalizeSpecConfig,
  normalizeStoredProduct,
  parseCloudFileId,
  parseListInput,
  validateGoodsId
};
