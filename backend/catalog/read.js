'use strict';

const { validConfig, withLower } = require('./layers');

function singleLayer(config) {
  if (!config || !Object.hasOwn(config, 'filling2')) return config;
  const { filling2, ...single } = config;
  return single;
}

function extend(base) {
  function normalizeSpecConfig(config) {
    if (!validConfig(config)) return null;
    const normalized = base.normalizeSpecConfig(singleLayer(config));
    if (normalized && Object.hasOwn(config, 'filling2')) return withLower(normalized, [...config.filling2]);
    return normalized;
  }

  function normalizeGoods(row) {
    if (!row || typeof row !== 'object') return base.normalizeGoods(row);
    const specConfig = normalizeSpecConfig(row.specConfig);
    const result = base.normalizeGoods({ ...row, specConfig: singleLayer(specConfig) });
    return { ...result, specConfig };
  }
  return { ...base, normalizeSpecConfig, normalizeGoods };
}

module.exports = { extend };
