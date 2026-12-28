'use strict';

const benefits = require('../../services/benefits');

// 仅取券的摘要。限制首页连续翻页次数，历史记录过多时不显示不完整的总数。
async function availableCoupons(active) {
  const seen = new Set();
  const coupons = [];
  let cursor = null;
  for (let page = 0; page < 5; page += 1) {
    const response = await benefits.listBenefits(cursor);
    if (!active()) return null;
    const result = response && response.result;
    const data = result && result.success === true && result.data;
    if (!data || !Array.isArray(data.items)) throw new Error('读取优惠券失败');
    for (const row of data.items) {
      if (!row || !['ACTIVE', 'active'].includes(row.status)) continue;
      if (typeof row.benefitCode !== 'string' || !row.benefitCode.trim() || seen.has(row.benefitCode)) continue;
      seen.add(row.benefitCode);
      const item = row.itemSnapshot || {};
      const title = row.title || item.title;
      const desc = row.desc || item.desc;
      coupons.push({
        id: coupons.length,
        title: typeof title === 'string' && title ? title : '积分权益',
        desc: typeof desc === 'string' ? desc : ''
      });
    }
    if (!data.hasMore) return { available: coupons.length, coupons };
    if (!data.nextCursor || data.nextCursor === cursor) throw new Error('优惠券分页失效');
    cursor = data.nextCursor;
  }
  return { available: '—', coupons, incomplete: true };
}

module.exports = { availableCoupons };
