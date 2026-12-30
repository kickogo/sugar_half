'use strict';

const categories = require('../constants/catalog-categories');
const MAX_RULES = 30;
const MAX_LIMIT = 8;
const defaultPairings = () => ({ enabled: true, limit: 3, rules: [] });
const keysOnly = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));

function validGoodsId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 64 && id === id.trim() && !/[\u0000-\u001f\u007f]/.test(id);
}

function normalizePairings(config) {
  if (!keysOnly(config, ['enabled', 'limit', 'rules']) || typeof config.enabled !== 'boolean' ||
      !Number.isSafeInteger(config.limit) || config.limit < 1 || config.limit > MAX_LIMIT) {
    throw new Error('请检查推荐开关和展示数量');
  }
  if (!Array.isArray(config.rules) || config.rules.length > MAX_RULES) throw new Error('最多设置 30 条搭配');
  const seen = new Set();
  const rules = [];
  for (const rule of config.rules) {
    if (!keysOnly(rule, ['goodsId', 'category']) || !validGoodsId(rule.goodsId) ||
        !(rule.category === '' || categories.some(item => item.id === rule.category))) {
      throw new Error('请检查搭配商品和关联分类');
    }
    const key = rule.category + ':' + rule.goodsId;
    if (seen.has(key)) throw new Error('此商品已关联相同分类');
    seen.add(key);
    rules.push({ goodsId: rule.goodsId, category: rule.category });
  }
  return { enabled: config.enabled, limit: config.limit, rules };
}

function isAddonProduct(goods) {
  return Boolean(goods && goods.status === 1 && !goods.archived && goods.addonEnabled === true &&
    Number.isSafeInteger(goods.priceCents) && Number.isSafeInteger(goods.addonPriceCents) &&
    goods.addonPriceCents >= 0 && goods.addonPriceCents < goods.priceCents);
}

const idOf = item => item.goodsId || item._id;
const compareHot = (a, b) => (b.buyCount || 0) - (a.buyCount || 0) || idOf(a).localeCompare(idOf(b));
const paid = new Set(['PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED']);

function isPreferenceOrder(order) {
  return Boolean(order && !order.demo && paid.has(order.status) && Array.isArray(order.items) &&
    (order.paymentMode == null || order.paymentMode === 'production') &&
    [undefined, null, 'NONE', 'REJECTED'].includes(order.refundStatus));
}

// 订单由调用方按本人身份读取，按购买过该款的订单数计偏好，避免团购数量左右推荐。
function preferences(orders, catalog) {
  const products = new Map();
  const groups = new Map();
  let used = 0;
  for (const order of orders) {
    if (!isPreferenceOrder(order)) continue;
    const ids = new Set();
    const types = new Set();
    for (const item of order.items) {
      if (!item || (item.quantity != null && (!Number.isSafeInteger(item.quantity) || item.quantity < 1))) continue;
      const row = catalog.get(item.goodsId);
      if (!row) continue;
      ids.add(item.goodsId);
      if (row.category) types.add(row.category);
    }
    for (const id of ids) products.set(id, (products.get(id) || 0) + 1);
    for (const type of types) groups.set(type, (groups.get(type) || 0) + 1);
    if (++used === 20) break;
  }
  return row => [products.get(idOf(row)) || 0, groups.get(row.category) || 0];
}

function rankPairings({ config = defaultPairings(), goods, cart, orders = [] }) {
  if (!config.enabled) return [];
  const catalog = new Map();
  for (const row of goods) {
    if (row && validGoodsId(idOf(row)) && row.status === 1 && !row.archived && row.specConfig &&
        Number.isSafeInteger(row.priceCents) && row.priceCents >= 0) catalog.set(idOf(row), row);
  }
  const used = new Set(cart.map(item => item.goodsId));
  const categoriesInCart = new Set(Array.from(used, id => catalog.get(id)?.category).filter(Boolean));
  const result = [];
  function pick(row) {
    if (!row || used.has(idOf(row)) || result.length >= config.limit) return;
    result.push(row);
    used.add(idOf(row));
  }
  for (const rule of config.rules) if (!rule.category) pick(catalog.get(rule.goodsId));
  for (const rule of config.rules) if (categoriesInCart.has(rule.category)) pick(catalog.get(rule.goodsId));
  // 限定分类的商品不能再通过热销或其他自动推荐绕过该条件。
  for (const rule of config.rules) used.add(rule.goodsId);
  if (result.length >= config.limit) return result;
  const available = [...catalog.values()].filter(row => !used.has(idOf(row))).sort(compareHot);
  if (cart.length) for (const row of available) if (isAddonProduct(row)) pick(row);
  const score = preferences(orders, catalog);
  const history = available.map(row => ({ row, score: score(row) }));
  history.sort((a, b) => b.score[0] - a.score[0] || b.score[1] - a.score[1] || compareHot(a.row, b.row));
  for (const { row } of history) pick(row);
  return result;
}

module.exports = {
  MAX_LIMIT, MAX_RULES, defaultPairings, normalizePairings, validGoodsId, isAddonProduct, isPreferenceOrder, rankPairings
};
