'use strict';

const SPEC_SECTIONS = Object.freeze([
  { key: 'size', label: '尺寸' }, { key: 'filling', label: '夹心' }, { key: 'card', label: '插牌 / 生日帽' },
  { key: 'candle', label: '蜡烛' }, { key: 'mention', label: '贺卡' }, { key: 'packaging', label: '包装' }, { key: 'cream', label: '奶油加量' }
]);
const SPEC_KEYS = Object.freeze(SPEC_SECTIONS.map(section => section.key));
const LAYERED_SECTIONS = Object.freeze([
  SPEC_SECTIONS[0], { key: 'filling', label: '上层夹心' }, { key: 'filling2', label: '下层夹心' },
  ...SPEC_SECTIONS.slice(2)
]);
const LAYERED_KEYS = Object.freeze(LAYERED_SECTIONS.map(section => section.key));

// 旧规格不补造第二层。配置中显式提供下层时，选项无效也不能退回单层。
function hasSecondLayer(value) {
  return Boolean(value && Object.prototype.hasOwnProperty.call(value, 'filling2'));
}
function specSectionsFor(config) { return hasSecondLayer(config) ? LAYERED_SECTIONS : SPEC_SECTIONS; }
function specKeysFor(config) { return hasSecondLayer(config) ? LAYERED_KEYS : SPEC_KEYS; }
function complete(value, keys) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key)));
}
const PRICED_SPEC_KEYS = Object.freeze(['size', 'packaging', 'cream']);
const PREFERRED_DEFAULTS = Object.freeze({
  card: '不需要', candle: '数字蜡烛', mention: '不需要', packaging: '礼盒', cream: '无需增量'
});

function optionName(option) { return typeof option === 'string' ? option : option && option.name; }

function normalizePriceDelta(option) {
  if (Number.isSafeInteger(option.priceDeltaCents) && option.priceDeltaCents >= 0) return option.priceDeltaCents;
  if (Number.isFinite(option.price) && option.price >= 0) {
    const cents = Math.round(option.price * 100);
    return Number.isSafeInteger(cents) ? cents : null;
  }
  return null;
}

function normalizeSpecOptions(specConfig, basePriceCents) {
  const keys = specKeysFor(specConfig);
  const valid = complete(specConfig, keys);
  return keys.reduce((result, key) => {
    const options = valid && Array.isArray(specConfig[key]) && specConfig[key].length <= 30 ? specConfig[key] : [];
    const normalized = [];
    const names = new Set();
    let invalid = false;
    for (const option of options) {
      if (typeof option === 'string') {
        if (!option.trim() || PRICED_SPEC_KEYS.includes(key)) { invalid = true; break; }
        if (names.has(option)) { invalid = true; break; }
        names.add(option);
        normalized.push({ name: option, priceDeltaCents: 0, price: 0 });
        continue;
      }
      if (!PRICED_SPEC_KEYS.includes(key) || !option || typeof option !== 'object' || Array.isArray(option) ||
          typeof option.name !== 'string' || !option.name || names.has(option.name)) { invalid = true; break; }
      names.add(option.name);
      const priceDeltaCents = normalizePriceDelta(option);
      if (priceDeltaCents === null) { invalid = true; break; }
      const choice = { name: option.name, priceDeltaCents, price: priceDeltaCents / 100 };
      // 仅给顾客选尺寸时补充完整售价。计价仍使用整数分差额，包装、奶油另计。
      if (key === 'size' && Number.isSafeInteger(basePriceCents) && basePriceCents >= 0) {
        choice.sizePriceText = formatMoney(basePriceCents + priceDeltaCents);
      }
      normalized.push(choice);
    }
    result[key] = invalid ? [] : normalized;
    return result;
  }, {});
}

function defaultSpec(specConfig) {
  return specKeysFor(specConfig).reduce((result, key) => {
    const options = specConfig && specConfig[key];
    const preferred = PREFERRED_DEFAULTS[key];
    const preferredOption = Array.isArray(options) ? options.find(option => optionName(option) === preferred) : null;
    result[key] = optionName(preferredOption || (Array.isArray(options) ? options[0] : null)) || '';
    return result;
  }, {});
}

function isSelectableSpec(spec, specConfig) {
  const keys = specKeysFor(specConfig);
  if (!complete(spec, keys) || !complete(specConfig, keys)) return false;
  return keys.every(key => (
    typeof spec[key] === 'string' && spec[key].trim() && Array.isArray(specConfig[key]) &&
    specConfig[key].some(option => optionName(option) === spec[key])
  ));
}

function isSameSpec(left, right) {
  const keys = specKeysFor(left);
  return complete(left, keys) && complete(right, keys) &&
    keys.every(key => typeof left[key] === 'string' && left[key].trim() && left[key] === right[key]);
}

function calculatePriceCents(basePriceCents, spec, specConfig) {
  if (!Number.isSafeInteger(basePriceCents) || basePriceCents < 0 || !isSelectableSpec(spec, specConfig)) return null;
  return PRICED_SPEC_KEYS.reduce((total, key) => {
    const selected = specConfig[key].find(option => optionName(option) === spec[key]);
    const delta = selected && typeof selected === 'object' ? normalizePriceDelta(selected) : 0;
    if (delta === null || !Number.isSafeInteger(total + delta)) return NaN;
    return total + delta;
  }, basePriceCents);
}

function formatSpecLines(spec) {
  const filling = hasSecondLayer(spec)
    ? ['上层：' + spec.filling, '下层：' + spec.filling2]
    : [spec && spec.filling];
  return {
    core: [spec && spec.size, ...filling].filter(Boolean).join(' · '),
    extra: SPEC_KEYS.slice(2).map(key => spec && spec[key]).filter(Boolean).join(' · ')
  };
}

function formatMoney(cents) { return Number.isSafeInteger(cents) && cents >= 0 ? (cents / 100).toFixed(2) : '--'; }

module.exports = { SPEC_SECTIONS, SPEC_KEYS, LAYERED_KEYS, specKeysFor, specSectionsFor, PRICED_SPEC_KEYS, calculatePriceCents,
  defaultSpec, formatMoney, formatSpecLines, isSameSpec, isSelectableSpec, normalizeSpecOptions, optionName };
