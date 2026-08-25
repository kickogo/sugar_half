'use strict';

const { BusinessError } = require('./core');

const SPEC_KEYS = ['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'];

function validateQuantity(value) {
  if (!Number.isInteger(value) || value < 1 || value > 99) {
    throw new BusinessError('INVALID_QUANTITY', '商品数量必须是1-99的整数');
  }
}

function optionNames(options) {
  return Array.isArray(options) ? options.map(option => typeof option === 'string' ? option : option && option.name) : [];
}

function parseLegacySpec(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split(' · ');
  if (parts.length !== SPEC_KEYS.length) return null;
  return SPEC_KEYS.reduce((result, key, index) => ({ ...result, [key]: parts[index] }), {});
}

function normalizeSpec(specInput, specConfig) {
  const input = typeof specInput === 'string' ? parseLegacySpec(specInput) : specInput;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BusinessError('INVALID_SPEC', '商品规格无效');
  const keys = Object.keys(input).sort();
  const expected = [...SPEC_KEYS].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    throw new BusinessError('INVALID_SPEC', '商品规格字段无效');
  }
  const normalized = {};
  SPEC_KEYS.forEach(key => {
    if (typeof input[key] !== 'string' || !optionNames(specConfig && specConfig[key]).includes(input[key])) {
      throw new BusinessError('INVALID_SPEC', `商品规格 ${key} 无效`);
    }
    normalized[key] = input[key];
  });
  return normalized;
}

function optionPrice(options, selectedName) {
  const selected = Array.isArray(options) ? options.find(option => option && typeof option === 'object' && option.name === selectedName) : null;
  if (!selected) return 0;
  if (Number.isSafeInteger(selected.priceDeltaCents) && selected.priceDeltaCents >= 0) return selected.priceDeltaCents;
  return Number.isFinite(selected.price) && selected.price >= 0 ? Math.round(selected.price * 100) : 0;
}

function unitPriceCents(goods, spec) {
  let cents = Number.isSafeInteger(goods.priceCents) && goods.priceCents >= 0
    ? goods.priceCents
    : Math.round(Number(goods.price) * 100);
  if (!Number.isSafeInteger(cents) || cents < 0) throw new BusinessError('INVALID_PRICE', '商品价格无效');
  cents += optionPrice(goods.specConfig && goods.specConfig.size, spec.size);
  cents += optionPrice(goods.specConfig && goods.specConfig.packaging, spec.packaging);
  cents += optionPrice(goods.specConfig && goods.specConfig.cream, spec.cream);
  return cents;
}

function pricedOrderItem(goods, specInput, quantity) {
  validateQuantity(quantity);
  const spec = normalizeSpec(specInput, goods.specConfig);
  const priceCents = unitPriceCents(goods, spec);
  return {
    goodsId: goods._id,
    name: goods.name,
    spec,
    specText: SPEC_KEYS.map(key => spec[key]).join(' · '),
    unitPriceCents: priceCents,
    unitPrice: priceCents / 100,
    quantity,
    imageUrl: goods.imageUrl || ''
  };
}

module.exports = { SPEC_KEYS, normalizeSpec, pricedOrderItem, unitPriceCents, validateQuantity };
