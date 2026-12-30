'use strict';

// 档位与已点亮清单都只来自会员服务，不依赖商品列表的分页或当前搜索结果。
function readProgress(value) {
  if (!value || !Array.isArray(value.goodsIds) || !Array.isArray(value.milestones)
    || !value.milestones.length || !Number.isSafeInteger(value.scores) || value.scores < 0
    || value.goodsIds.some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('图鉴进度不可用');
  }
  const ids = new Set(value.goodsIds);
  let last = 0;
  const rewards = value.milestones.map(row => {
    if (!row || !Number.isSafeInteger(row.threshold) || row.threshold <= last ||
      !Number.isSafeInteger(row.points) || row.points <= 0 || typeof row.claimed !== 'boolean') {
      throw new Error('收集奖励不可用');
    }
    last = row.threshold;
    const remaining = Math.max(0, last - ids.size);
    const ready = !row.claimed && remaining === 0;
    const label = row.claimed ? '已领取' : ready ? '领取奖励' : '还差 ' + remaining + ' 款';
    return { threshold:last, points:row.points, claimed:row.claimed, ready, label };
  });
  const unclaimed = rewards.filter(item => !item.claimed);
  const available = unclaimed.filter(item => item.ready).length;
  const hint = available ? '有 ' + available + ' 份收集奖励可以领取'
    : unclaimed.length ? '再点亮 ' + (unclaimed[0].threshold - ids.size) + ' 款，领 ' + unclaimed[0].points + ' 积分'
    : '本期奖励已集齐，继续发现新口味';
  return {
    ids, summary: { count:ids.size, rewards, hint, scores:value.scores,
      percent:Math.min(100, Math.round(ids.size / last * 100)) }
  };
}

module.exports = { readProgress };
