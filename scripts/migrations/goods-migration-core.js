'use strict';

const PRICED_SPEC_KEYS = ['size', 'packaging', 'cream'];
const TEXT_SPEC_KEYS = ['filling', 'card', 'candle', 'mention'];

function moneyToCents(cents, yuan, field) {
  const result = Number.isSafeInteger(cents) ? cents : Math.round(yuan * 100);
  if (!Number.isSafeInteger(result) || result < 0) throw new Error(`${field} 不是有效的非负金额`);
  return result;
}

function buildSearchText(goods) {
  return `${goods.name || ''} ${goods.desc || ''}`.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeGoods(goods, now = Date.now()) {
  if (!goods || typeof goods.name !== 'string' || !goods.name.trim()) throw new Error('name 无效');
  const next = {
    priceCents: moneyToCents(goods.priceCents, goods.price, 'price'),
    searchText: buildSearchText(goods),
    createdAt: Number.isFinite(goods.createdAt) ? goods.createdAt : now,
    updatedAt: Number.isFinite(goods.updatedAt) ? goods.updatedAt : now
  };
  if (!goods.specConfig || typeof goods.specConfig !== 'object') throw new Error('specConfig 无效');
  next.specConfig = { ...goods.specConfig };
  for (const key of TEXT_SPEC_KEYS) {
    if (!Array.isArray(goods.specConfig[key]) || goods.specConfig[key].length === 0 || goods.specConfig[key].some(option => typeof option !== 'string' || !option)) {
      throw new Error(`specConfig.${key} 无效`);
    }
  }
  for (const key of PRICED_SPEC_KEYS) {
    if (
      !Array.isArray(goods.specConfig[key]) ||
      goods.specConfig[key].length === 0 ||
      goods.specConfig[key].some(option => !option || typeof option !== 'object' || typeof option.name !== 'string' || !option.name)
    ) {
      throw new Error(`specConfig.${key} 无效`);
    }
    next.specConfig[key] = goods.specConfig[key].map(option => ({
      ...option,
      priceDeltaCents: moneyToCents(option.priceDeltaCents, option.price || 0, `specConfig.${key}.price`)
    }));
  }
  return next;
}

function planMigration(goods, now = Date.now()) {
  const updates = [];
  const errors = [];
  goods.forEach((item, index) => {
    try {
      const patch = normalizeGoods(item, now);
      if (JSON.stringify({ ...item, ...patch }) !== JSON.stringify(item)) updates.push({ index, id: item._id || null, patch });
    } catch (error) {
      errors.push({ index, id: item && item._id || null, error: error.message });
    }
  });
  return { scanned: goods.length, updateCount: updates.length, errorCount: errors.length, updates, errors };
}

module.exports = { buildSearchText, moneyToCents, normalizeGoods, planMigration };
