'use strict';

// 旧商品没有 filling2。双层商品的上下层必须分别在该层的可选口味中。
const STANDARD = Object.freeze(['size','filling','card','candle','mention','packaging','cream']);
const DOUBLE = Object.freeze(['size','filling','filling2','card','candle','mention','packaging','cream']);
const split = value => value != null && Object.hasOwn(value,'filling2');
const keysFor = value => split(value) ? DOUBLE : STANDARD;

function withLower(single, filling2) {
  const { size, filling, ...extras } = single;
  return { size, filling, filling2, ...extras };
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
}

function validFlavors(values) {
  return Array.isArray(values) && values.length > 0 && values.length <= 30 &&
    new Set(values).size === values.length &&
    values.every(v => typeof v === 'string' && v.trim() && Array.from(v).length <= 40 && !/[\u0000-\u001f\u007f]/.test(v));
}

function validConfig(config) {
  return exactKeys(config,keysFor(config)) && validFlavors(config.filling) &&
    (!split(config) || validFlavors(config.filling2));
}

// 双层快照始终以对象提交。文字只用于展示，不能据此推测缺失的下层。
function formatSpec(spec, fallback = '') {
  const keys = keysFor(spec);
  if (!exactKeys(spec,keys) || keys.some(key => typeof spec[key] !== 'string' || !spec[key])) {
    return typeof fallback === 'string' ? fallback : '';
  }
  return keys.map(key => {
    if (key === 'filling' && split(spec)) return '上层：' + spec.filling;
    if (key === 'filling2') return '下层：' + spec.filling2;
    return spec[key];
  }).join(' · ');
}

// 单层沿用既有购物车的合并键。双层使用有序数组，口味文字中的分隔符不会串到另一层。
function canonicalSpecKey(spec) {
  if (split(spec)) return JSON.stringify(DOUBLE.map(key => spec[key]));
  return STANDARD.map(key => key + ':' + spec[key]).join('|');
}

module.exports = {keysFor,withLower,exactKeys,validConfig,formatSpec,canonicalSpecKey};
