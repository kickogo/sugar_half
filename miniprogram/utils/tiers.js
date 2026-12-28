'use strict';

// 仅作规则展示。个人等级、资产和结算金额均以服务端返回值为准。
const TIERS = [
  { level: 1, name: '初樱', threshold: 0, discountText: '日常价', rateText: '1 倍积分' },
  { level: 2, name: '莓果', threshold: 30, discountText: '9.6 折', rateText: '1.2 倍积分' },
  { level: 3, name: '香缇', threshold: 60, discountText: '9.5 折', rateText: '1.3 倍积分' },
  { level: 4, name: '丝绒', threshold: 100, discountText: '9.2 折', rateText: '1.5 倍积分' },
  { level: 5, name: '臻选', threshold: 200, discountText: '8.8 折', rateText: '2 倍积分' }
].map(row => ({ ...row, stars: '✦'.repeat(row.level) }));

function isInactive(status) {
  return status === 'SUSPENDED' || status === 'EXPIRED';
}

function membership(data) {
  if (data && data.enabled === false) return null;
  if (!data || data.enabled !== true || !Number.isInteger(data.level) || !TIERS[data.level - 1]
    || ![data.growth, data.scores, data.balanceCents].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('会员资料格式错误');
  }
  const { level, growth, scores } = data;
  const tier = TIERS[level - 1];
  const next = TIERS[level];
  const remaining = next && Math.max(0, next.threshold - growth);
  return {
    tier, growth, scores,
    inactive: isInactive(data.memberStatus),
    balance: (data.balanceCents / 100).toFixed(2),
    giftCount: Array.isArray(data.gifts) ? (data.gifts.length >= 50 ? '50+' : data.gifts.length) : '—',
    progress: isInactive(data.memberStatus) ? '会员权益已暂停' : (next ? '距' + next.name + '还差 ' + remaining + ' 成长值' : '已达最高等级'),
    steps: next ? Math.max(0, Math.floor(10 - 10 * remaining / (next.threshold - tier.threshold))) : 10
  };
}

module.exports = { TIERS, membership, isInactive };
