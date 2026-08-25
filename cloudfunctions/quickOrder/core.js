'use strict';

const SPEC_KEYS = [
  'size',
  'filling',
  'card',
  'candle',
  'mention',
  'packaging',
  'cream'
];

const MAX_QUANTITY = 99;

class BusinessError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BusinessError';
    this.code = code;
  }
}

function validateQuantity(value) {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1 || value > MAX_QUANTITY) {
    throw new BusinessError('INVALID_QUANTITY', `商品数量必须是 1-${MAX_QUANTITY} 的整数`);
  }
  return value;
}

function validateId(value, fieldName) {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > 64 ||
    value !== value.trim()
  ) {
    throw new BusinessError('INVALID_ARGUMENT', `${fieldName} 无效`);
  }
  return value;
}

function parseLegacySpec(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split(' · ');
  if (parts.length !== SPEC_KEYS.length) return null;
  return SPEC_KEYS.reduce((result, key, index) => {
    result[key] = parts[index];
    return result;
  }, {});
}

function optionNames(options) {
  if (!Array.isArray(options)) return [];
  return options.map(option => typeof option === 'string' ? option : option && option.name);
}

function normalizeSpec(specInput, specConfig) {
  const input = typeof specInput === 'string' ? parseLegacySpec(specInput) : specInput;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BusinessError('INVALID_SPEC', '商品规格无效');
  }
  const inputKeys = Object.keys(input).sort();
  const expectedKeys = [...SPEC_KEYS].sort();
  if (inputKeys.length !== expectedKeys.length || inputKeys.some((key, index) => key !== expectedKeys[index])) {
    throw new BusinessError('INVALID_SPEC', '商品规格字段无效');
  }
  const normalized = {};
  for (const key of SPEC_KEYS) {
    const value = input[key];
    if (typeof value !== 'string' || !optionNames(specConfig && specConfig[key]).includes(value)) {
      throw new BusinessError('INVALID_SPEC', `商品规格 ${key} 无效`);
    }
    normalized[key] = value;
  }
  return normalized;
}

function optionPrice(options, selectedName) {
  if (!Array.isArray(options)) return 0;
  const selected = options.find(option => option && typeof option === 'object' && option.name === selectedName);
  if (!selected) return 0;
  if (Number.isSafeInteger(selected.priceDeltaCents) && selected.priceDeltaCents >= 0) return selected.priceDeltaCents;
  return Number.isFinite(selected.price) && selected.price >= 0 ? Math.round(selected.price * 100) : 0;
}

function toCents(yuan) {
  if (!Number.isFinite(yuan) || yuan < 0) {
    throw new BusinessError('INVALID_PRICE', '商品价格无效');
  }
  return Math.round(yuan * 100);
}

function calculateUnitPriceCents(goods, spec) {
  let cents = Number.isSafeInteger(goods.priceCents) && goods.priceCents >= 0
    ? goods.priceCents
    : toCents(goods.price);
  const config = goods.specConfig || {};
  cents += optionPrice(config.size, spec.size);
  cents += optionPrice(config.packaging, spec.packaging);
  cents += optionPrice(config.cream, spec.cream);
  return cents;
}

function formatSpec(spec) {
  return SPEC_KEYS.map(key => spec[key]).join(' · ');
}

function pricedOrderItem(goods, specInput, quantity) {
  validateQuantity(quantity);
  const spec = normalizeSpec(specInput, goods.specConfig);
  const unitPriceCents = calculateUnitPriceCents(goods, spec);
  return {
    goodsId: goods._id,
    name: goods.name,
    spec,
    specText: formatSpec(spec),
    unitPriceCents,
    unitPrice: unitPriceCents / 100,
    quantity,
    imageUrl: goods.imageUrl || ''
  };
}

function validateRequestId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{12,64}$/.test(value)) {
    throw new BusinessError('INVALID_REQUEST_ID', '结算请求标识无效');
  }
  return value;
}

module.exports = {
  BusinessError,
  SPEC_KEYS,
  calculateUnitPriceCents,
  formatSpec,
  normalizeSpec,
  parseLegacySpec,
  pricedOrderItem,
  validateId,
  validateQuantity,
  validateRequestId
};
