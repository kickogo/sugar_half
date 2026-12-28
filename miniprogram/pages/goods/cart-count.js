'use strict';

const cart = require('../../services/cart');
const { pendingCartWrites, showCartCount } = require('../../utils/cart-activity');

// 首页和点单页共用已有查询，页面离开后不再更新全局角标。
async function refreshCartCount(page, client = wx) {
  const request = page._cartRequest = {};
  const waiting = pendingCartWrites();
  if (waiting) await waiting;
  if (request !== page._cartRequest) return;
  let rows = [];
  try {
    const response = await cart.list(client);
    const result = response && response.result;
    if (result && result.success === true && Array.isArray(result.data)) rows = result.data;
  } catch (_) {
    // 在购物车页面提供完整的失败重试流程。
  }
  if (request !== page._cartRequest) return;
  const cartCount = showCartCount(client, rows);
  page.setData({ cartCount });
  return cartCount;
}

module.exports = { refreshCartCount };
