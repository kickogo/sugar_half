'use strict';

const MILESTONES = [
  { threshold: 3, points: 100 },
  { threshold: 5, points: 200 },
  { threshold: 8, points: 500 }
];
const PAID_STATUSES = ['PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED'];

// 仅接受服务端按本人身份筛过的订单快照。历史已履约订单可能没有 paidAt。
function collectGoods(orders, goods) {
  for (const order of orders) {
    if (!order || (order.paymentMode != null && order.paymentMode !== 'production') ||
        !PAID_STATUSES.includes(order.status) ||
        !['NONE', 'REJECTED'].includes(order.refundStatus ?? 'NONE') || !Array.isArray(order.items)) continue;
    for (const item of order.items) {
      if (!item || item.addon || typeof item.goodsId !== 'string') continue;
      const goodsId = item.goodsId.trim();
      if (!goodsId || goodsId.length > 64) continue;
      if (item.quantity != null && (!Number.isSafeInteger(item.quantity) || item.quantity <= 0)) continue;
      goods.add(goodsId);
    }
  }
}

function progressOf(goods, claimedThresholds, scores) {
  return {
    goodsIds: Array.from(goods).sort(),
    milestones: MILESTONES.map(({ threshold, points }) => ({
      threshold, points, claimed: claimedThresholds.includes(threshold)
    })),
    scores
  };
}

function collectionProgress(orders, claimedThresholds, scores) {
  const goods = new Set();
  collectGoods(orders, goods);
  return progressOf(goods, claimedThresholds, scores);
}

module.exports = { MILESTONES, PAID_STATUSES, collectGoods, progressOf, collectionProgress };
