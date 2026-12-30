'use strict';

// 仅作规则展示。个人等级、资产和结算金额均以服务端返回值为准。
const TIERS = [
  { level: 1, name: '初见', threshold: 0, discountText: '日常价', rateText: '1 倍积分' },
  { level: 2, name: '相知', threshold: 30, discountText: '9.6 折', rateText: '1.2 倍积分' },
  { level: 3, name: '心动', threshold: 60, discountText: '9.5 折', rateText: '1.3 倍积分' },
  { level: 4, name: '告白', threshold: 100, discountText: '9.2 折', rateText: '1.5 倍积分' },
  { level: 5, name: '热恋', threshold: 200, discountText: '8.8 折', rateText: '2 倍积分' }
];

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
  // 成长进度按当前档与下一档的门槛计算，最高等级显示满格。
  const progressPercent = next ? Math.max(0, Math.round(100 * (1 - remaining / (next.threshold - tier.threshold)))) : 100;
  const progress = isInactive(data.memberStatus) ? '会员权益已暂停'
    : next ? '再获 ' + remaining + ' 成长值，升至「' + next.name + '」' : '已达最高等级';
  return {
    tier, growth, scores, progressPercent,
    inactive: isInactive(data.memberStatus),
    balance: (data.balanceCents / 100).toFixed(2),
    giftCount: Array.isArray(data.gifts) ? (data.gifts.length >= 50 ? '50+' : data.gifts.length) : '—',
    progress,
    cardHint: next && !isInactive(data.memberStatus) ? '还差 ' + remaining + ' 成长值升级' : progress,
    steps: Math.floor(progressPercent / 10)
  };
}

module.exports = { TIERS, membership, isInactive };
