'use strict';

const SPEC_SECTIONS = Object.freeze([
  { key: 'size', label: '份量' }, { key: 'filling', label: '夹心' }, { key: 'card', label: '插牌 / 生日帽' },
  { key: 'candle', label: '蜡烛' }, { key: 'mention', label: '贺卡' }, { key: 'packaging', label: '包装' }, { key: 'cream', label: '奶油加量' }
]);
const SPEC_KEYS = Object.freeze(SPEC_SECTIONS.map(section => section.key));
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

function normalizeSpecOptions(specConfig) {
  if (!specConfig || typeof specConfig !== 'object' || Array.isArray(specConfig) ||
      Object.keys(specConfig).sort().join('|') !== [...SPEC_KEYS].sort().join('|')) {
    return SPEC_KEYS.reduce((result, key) => { result[key] = []; return result; }, {});
  }
  return SPEC_KEYS.reduce((result, key) => {
    const options = specConfig && Array.isArray(specConfig[key]) ? specConfig[key] : [];
    const normalized = [];
    const names = new Set();
    let invalid = false;
    for (const option of options) {
      if (typeof option === 'string') {
        if (!option || PRICED_SPEC_KEYS.includes(key)) { invalid = true; break; }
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
      normalized.push({ name: option.name, priceDeltaCents, price: priceDeltaCents / 100 });
    }
    result[key] = invalid ? [] : normalized;
    return result;
  }, {});
}

function defaultSpec(specConfig) {
  return SPEC_KEYS.reduce((result, key) => {
    const options = specConfig && specConfig[key];
    const preferred = PREFERRED_DEFAULTS[key];
    const preferredOption = Array.isArray(options) ? options.find(option => optionName(option) === preferred) : null;
    result[key] = optionName(preferredOption || (Array.isArray(options) ? options[0] : null)) || '';
    return result;
  }, {});
}

function isSelectableSpec(spec, specConfig) {
  if (!spec || !specConfig || Object.keys(spec).length !== SPEC_KEYS.length) return false;
  return Boolean(SPEC_KEYS.every(key => (
    typeof spec[key] === 'string' && Array.isArray(specConfig[key]) &&
    specConfig[key].some(option => optionName(option) === spec[key])
  )));
}

function isSameSpec(left, right) {
  return Boolean(left && right && Object.keys(left).length === SPEC_KEYS.length && Object.keys(right).length === SPEC_KEYS.length &&
    SPEC_KEYS.every(key => left[key] === right[key]));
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
  return {
    core: [spec && spec.size, spec && spec.filling].filter(Boolean).join(' · '),
    extra: SPEC_KEYS.slice(2).map(key => spec && spec[key]).filter(Boolean).join(' · ')
  };
}

function formatMoney(cents) { return Number.isSafeInteger(cents) && cents >= 0 ? (cents / 100).toFixed(2) : '--'; }

module.exports = { SPEC_SECTIONS, SPEC_KEYS, PRICED_SPEC_KEYS, calculatePriceCents, defaultSpec, formatMoney, formatSpecLines, isSameSpec, isSelectableSpec, normalizeSpecOptions, optionName };
