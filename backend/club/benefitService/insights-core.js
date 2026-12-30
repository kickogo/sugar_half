'use strict';

// 在服务端与离线预览共用，不依赖本机时区。所有时间均为毫秒，金额均为分。
const HOUR = 3600000;
const DAY = 24 * HOUR;
const OFFSET = 8 * HOUR;
const PAID = new Set(['PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED']);

function rangeFor(days, now) {
  if (![1, 7, 30].includes(days) || !Number.isSafeInteger(now) || now < 0 || now > 8640000000000000) {
    throw Object.assign(new Error('请选择今日、近 7 天或近 30 天'), { code: 'OPS_INVALID' });
  }
  const midnight = Math.floor((now + OFFSET) / DAY) * DAY - OFFSET;
  const from = midnight - (days - 1) * DAY;
  return { from, previousFrom: from - days * DAY, to: now };
}

function check(condition) {
  if (!condition) throw Object.assign(new Error('经营记录异常，请核对订单与会员数据'), { code: 'OPS_DATA_INVALID' });
}

function count(value) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}

function totals() {
  return {
    grossCents: 0, refundCents: 0, netCents: 0, wechatCents: 0, balanceCents: 0,
    paidCount: 0, refundCount: 0, orderCount: 0, averageCents: 0, newMembers: 0,
    couponOrders: 0, couponCents: 0, discountCents: 0, couponSalesCents: 0
  };
}

// 同一商品不同规格与加价购合并计件，显示最近一次有效支付时的商品名。
function addProducts(ranking, order) {
  check(Array.isArray(order.items) && order.items.length);
  for (const item of order.items) {
    check(item && typeof item.goodsId === 'string' && item.goodsId && typeof item.name === 'string' && item.name.trim());
    const { goodsId, quantity, unitPriceCents } = item;
    const name = item.name.trim();
    check(count(quantity) > 0);
    const row = ranking.get(goodsId) || { name, paidAt: order.paidAt, quantity: 0, amountCents: 0 };
    if (order.paidAt > row.paidAt || (order.paidAt === row.paidAt && name < row.name)) {
      row.name = name;
      row.paidAt = order.paidAt;
    }
    row.quantity = count(row.quantity + quantity);
    row.amountCents = count(row.amountCents + count(unitPriceCents) * quantity);
    ranking.set(goodsId, row);
  }
}

function addOrder(total, order) {
  const wechat = count(order.totalPriceCents);
  check(wechat > 0);
  const club = order.club || {};
  const balance = count(club.balanceUsedCents ?? 0);
  const amount = count(wechat + balance);
  total.paidCount++;
  total.grossCents = count(total.grossCents + amount);
  // 整单退款按支付日期冲回，审核中、退款失败等状态仍归原支付期。
  if (order.refundStatus === 'SUCCEEDED') {
    total.refundCount++;
    total.refundCents += amount;
    return 0;
  }
  total.orderCount++;
  total.netCents += amount;
  total.wechatCents += wechat;
  total.balanceCents += balance;
  total.discountCents = count(total.discountCents + count(club.discountCents ?? 0));
  const coupon = count(club.couponCents ?? 0);
  if (coupon) {
    total.couponOrders++;
    total.couponCents = count(total.couponCents + coupon);
    total.couponSalesCents += amount;
  }
  return amount;
}

function summarize({ orders, users, days, now } = {}) {
  const { from, previousFrom } = rangeFor(days, now);
  check(Array.isArray(orders) && Array.isArray(users));
  const current = totals();
  const previous = totals();
  const step = days === 1 ? HOUR : DAY;
  const index = at => Math.floor((at - from) / step);
  const series = Array.from({ length: index(now) + 1 }, (_, i) => ({
    at: from + i * step, netCents: 0, orderCount: 0, newMembers: 0
  }));
  const ranking = new Map();
  for (const order of orders) {
    if (!order || order.paymentMode !== 'production' || !PAID.has(order.status)) continue;
    const at = count(order.paidAt);
    if (at < previousFrom || at > now) continue;
    const amount = addOrder(at < from ? previous : current, order);
    if (at < from || !amount) continue;
    const point = series[index(at)];
    point.orderCount++;
    point.netCents += amount;
    addProducts(ranking, order);
  }
  for (const user of users) {
    const at = count(user && user.createdAt);
    if (at < previousFrom || at > now) continue;
    if (at < from) previous.newMembers++;
    else {
      current.newMembers++;
      series[index(at)].newMembers++;
    }
  }
  for (const total of [current, previous]) {
    if (total.orderCount) total.averageCents = Math.round(total.netCents / total.orderCount);
  }
  const products = [...ranking.values()]
    .sort((a, b) => b.quantity - a.quantity || b.amountCents - a.amountCents ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, 10)
    .map(({ name, quantity, amountCents }) => ({ name, quantity, amountCents }));
  return { days, asOf: now, from, previousFrom, current, previous, series, products };
}

module.exports = { rangeFor, summarize };
