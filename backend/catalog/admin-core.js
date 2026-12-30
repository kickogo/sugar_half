'use strict';

const base = require('./base-core');
const { exactKeys, keysFor, withLower } = require('./layers');

function invalid() {
  throw new base.CatalogAdminError('INVALID_SPEC', '请检查夹心及其他商品规格');
}

// 上下层分别沿用既有无加价夹心校验，不把新增字段交给只接受七项的旧校验器。
function normalizeSpecConfig(config) {
  if (!exactKeys(config, keysFor(config))) invalid();
  if (!Object.hasOwn(config, 'filling2')) return base.normalizeSpecConfig(config);
  const { filling2, ...single } = config;
  const first = base.normalizeSpecConfig(single);
  const second = base.normalizeSpecConfig({ ...single, filling: filling2 });
  return withLower(first, second.filling);
}

function normalizeProduct(product, options) {
  const config = product?.specConfig;
  if (!config || !Object.hasOwn(config, 'filling2')) return base.normalizeProduct(product, options);
  const { filling2, ...single } = normalizeSpecConfig(config);
  const result = base.normalizeProduct({ ...product, specConfig: single }, options);
  result.specConfig = withLower(result.specConfig, filling2);
  return result;
}

// 分页位置绑定状态、关键字和分类。沿用原有签名算法和校验入口。
function filters(value) {
  return { status: value.status, keyword: JSON.stringify([value.category || '', value.keyword]) };
}
function encodeCursor(row, value, secret) {
  return base.encodeCursor(row, filters(value), secret);
}
function decodeCursor(cursor, value, secret) {
  return base.decodeCursor(cursor, filters(value), secret);
}
function parseListInput(event = {}, secret) {
  const { category = '', cursor } = event;
  if (typeof category !== 'string' || (category && !/^[A-Za-z0-9_-]{1,40}$/.test(category))) {
    throw new base.CatalogAdminError('INVALID_ARGUMENT', '商品分类无效');
  }
  const input = { ...base.parseListInput({ ...event, cursor: null }, secret), category };
  input.cursor = decodeCursor(cursor, input, secret);
  return input;
}

module.exports = { ...base, normalizeProduct, normalizeSpecConfig, parseListInput, encodeCursor, decodeCursor };
