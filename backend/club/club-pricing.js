'use strict';

const thresholds = [0, 30, 60, 100, 200];
const discount = [100, 96, 95, 92, 88];
const rates = [10, 12, 13, 15, 20];
function fail(code, message) { throw Object.assign(new Error(message), { code }); }
function natural(n) {
  if (!Number.isSafeInteger(n) || n < 0) fail('CLUB_DATA_INVALID', '会员数据异常，请联系门店');
  return n;
}
function quote(member, subtotalCents, deliveryFeeCents, coupon, useBalance) {
  const level = member.level;
  if (!Number.isInteger(level) || level < 1 || level > 5 || !natural(subtotalCents)) {
    fail('CLUB_PRICE_INVALID','无法计算会员价');
  }
  const after = Math.floor(natural(subtotalCents * discount[level - 1] + 50) / 100);
  let couponCents = 0;
  if (coupon) {
    const item = coupon.itemSnapshot;
    if (coupon.clubVersion !== 1 || !item || item.kind !== 'coupon' || !Number.isFinite(item.faceValue) ||
        !Number.isSafeInteger(item.minSpendCents) || item.minSpendCents < 0 ||
        after < item.minSpendCents || item.faceValue <= 0) fail('CLUB_COUPON_UNAVAILABLE','该券不适用或未达到使用门槛');
    couponCents = Math.min(after, natural(Math.round(item.faceValue * 100)));
  }
  const payable = natural(after - couponCents + natural(deliveryFeeCents));
  if (payable < 1) fail('CLUB_COUPON_UNAVAILABLE','微信支付至少需要 0.01 元，请更换优惠券');
  const balanceUsedCents = useBalance ? Math.min(payable - 1, natural(member.balanceCents)) : 0;
  const totalPriceCents = payable - balanceUsedCents;
  // 积分兑换券补现金按混合支付处理，成长值仍按实际微信支付计算。
  const rateTenths = coupon?.source === 'redeem' ? 0 : rates[level - 1];
  return { level, subtotalCents, discountCents: subtotalCents - after, couponCents, deliveryFeeCents,
    balanceUsedCents, totalPriceCents, rateTenths, earnedGrowth: Math.floor(totalPriceCents / 1000),
    earnedScores: Math.floor(natural(Math.floor(totalPriceCents / 100) * rateTenths) / 10) };
}

module.exports = { thresholds, natural, fail, quote };
