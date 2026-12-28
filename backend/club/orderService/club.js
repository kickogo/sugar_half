'use strict';

const { BusinessError, deterministicId, validateId } = require('./core');
const { getMember, changePoints, quote } = require('./club-common');

function check(valid) {
  if (!valid) throw new BusinessError('CLUB_DATA_INVALID', '会员账目不一致，请联系门店');
}

function natural(value) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}

async function update(tx, collection, id, data) {
  const result = await tx.collection(collection).doc(id).update({ data });
  check(result.stats.updated === 1);
}

async function couponFor(tx, openid, id) {
  const { data } = await tx.collection('benefits').doc(id).get();
  if (!data || data._openid !== openid || data.clubVersion !== 1 || data.itemSnapshot?.kind !== 'coupon'
    || !['offer', 'redeem'].includes(data.source) || !Number.isSafeInteger(data.expiresAt)) {
    throw new BusinessError('CLUB_COUPON_UNAVAILABLE', '该券不可用，请重新选择');
  }
  return data;
}

// 试算与下单只接受用户选择。商品、配送、券、当前等级和可用余额均在服务端读取。
async function checkout(tx, { openid, orderId, selection, subtotalCents, deliveryFeeCents, now }) {
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)
      || typeof selection.useBalance !== 'boolean') {
    throw new BusinessError('CLUB_SELECTION_INVALID', '请重新确认会员优惠');
  }
  const benefitId = selection.benefitId ?? '';
  const coupon = benefitId === '' ? null : await couponFor(tx, openid, validateId(benefitId, '优惠券'));
  if (coupon && (coupon.status !== 'ACTIVE' || coupon.expiresAt <= now)) {
    throw new BusinessError('CLUB_COUPON_UNAVAILABLE', '该券不可用，请重新选择');
  }
  const member = await getMember(tx, openid, now, Boolean(orderId));
  const active = ['ACTIVE', 'NONE'].includes(member.memberStatus);
  if (!active && (coupon || selection.useBalance)) {
    throw new BusinessError('CLUB_MEMBER_INACTIVE', '会员账户暂不可用，请取消优惠或联系门店');
  }
  const price = quote(active ? member : {level:1}, subtotalCents, deliveryFeeCents, coupon, selection.useBalance);
  if (!active) Object.assign(price, { earnedGrowth: 0, earnedScores: 0, rateTenths: 0 });
  if (!orderId) return price;
  if (selection.expectedTotalCents !== price.totalPriceCents) {
    throw new BusinessError('CLUB_PRICE_CHANGED', '优惠或应付金额已变化，请重新确认');
  }
  if (coupon) {
    await update(tx, 'benefits', benefitId, { status: 'LOCKED', lockedOrderId: orderId, updatedAt: now });
  }
  if (price.balanceUsedCents) {
    await update(tx, 'users', member._id, {
      balanceCents: natural(member.balanceCents - price.balanceUsedCents), updatedAt: now
    });
  }
  return { version: 1, benefitId, ...price };
}

async function account(tx, order, now) {
  const club = order.club;
  check(club.version === 1 && club.totalPriceCents === order.totalPriceCents
    && club.subtotalCents === order.subtotalCents && club.deliveryFeeCents === order.deliveryFeeCents
    && natural(club.subtotalCents) - natural(club.discountCents) - natural(club.couponCents)
      + natural(club.deliveryFeeCents) - natural(club.balanceUsedCents) === natural(club.totalPriceCents));
  natural(club.earnedScores);
  natural(club.earnedGrowth);
  return getMember(tx, order._openid, now, true);
}

async function moveCoupon(tx, order, now, action) {
  const { benefitId } = order.club;
  if (!benefitId) return;
  const coupon = await couponFor(tx, order._openid, benefitId);
  const available = coupon.expiresAt > now;
  if (action === 'refund') {
    check(coupon.status === 'USED' && coupon.usedOrderId === order._id);
    if (coupon.source !== 'offer' || !available) return;
    return update(tx, 'benefits', benefitId, {
      status: 'ACTIVE', usedOrderId: null, usedAt: null, updatedAt: now
    });
  }
  check(coupon.status === 'LOCKED' && coupon.lockedOrderId === order._id);
  // 以提交订单时锁定的价格为准，支付等待期间到期的券仅在取消时转为已过期。
  await update(tx, 'benefits', benefitId, {
    lockedOrderId: null, updatedAt: now,
    ...(action === 'pay' ? { status: 'USED', usedOrderId: order._id, usedAt: now }
      : { status: available ? 'ACTIVE' : 'EXPIRED' })
  });
}

async function release(tx, order, now) {
  const member = await account(tx, order, now);
  await moveCoupon(tx, order, now, 'cancel');
  if (order.club.balanceUsedCents) {
    await update(tx, 'users', member._id, {
      balanceCents: natural(member.balanceCents + order.club.balanceUsedCents), updatedAt: now
    });
  }
}

async function settle(tx, order, now) {
  const member = await account(tx, order, now);
  const { earnedScores, earnedGrowth } = order.club;
  await moveCoupon(tx, order, now, 'pay');
  if (earnedScores) {
    await changePoints(tx, member, { type: 'award', delta: earnedScores, title: '消费赠分', now, orderId: order._id });
  }
  await update(tx, 'users', member._id, { growth: natural(member.growth + earnedGrowth), updatedAt: now });
  await tx.collection('score_ledgers').add({ data: {
    _id: deterministicId('sld', 'award', order._id), _openid: order._openid,
    sourceType: 'order_award', sourceId: order._id, delta: earnedScores, growthDelta: earnedGrowth,
    balanceAfter: member.scores, debtAfter: member.scoreDebt, createdAt: now
  } });
}

async function refundAccount(tx, order, now) {
  const member = await account(tx, order, now);
  const { data } = await tx.collection('score_ledgers')
    .where({ sourceType: 'order_award', sourceId: order._id }).limit(2).get();
  const award = data[0];
  check(data.length === 1 && award._openid === order._openid && award.delta === order.club.earnedScores
    && award.growthDelta === order.club.earnedGrowth);
  return member;
}

async function freeze(tx, order, now) {
  const member = await refundAccount(tx, order, now);
  const frozen = Math.min(member.scores, order.club.earnedScores);
  if (frozen) {
    await changePoints(tx, member, { type: 'freeze', delta: -frozen, title: '退款申请冻结', now, orderId: order._id });
  }
  return frozen;
}

async function resolveRefund(tx, order, refund, now, success) {
  const member = await refundAccount(tx, order, now);
  const { earnedScores, earnedGrowth, balanceUsedCents } = order.club;
  const frozen = natural(refund.frozenScores);
  const held = member.frozenLots.filter(lot => lot.orderId === order._id);
  check(frozen <= earnedScores && frozen === held.reduce((n, lot) => n + natural(lot.amount), 0));
  if (!success) {
    if (frozen) {
      await changePoints(tx, member, { type: 'unfreeze', delta: frozen, title: '退款驳回解冻', now, orderId: order._id });
    }
    return;
  }
  if (earnedScores) {
    // 冻结部分在发起时已移出可用积分，仅对其余部分扣分或记欠分。
    await changePoints(tx, member, {
      type: 'refund', delta: frozen - earnedScores, title: '退款扣回赠分', now, orderId: order._id
    });
  }
  await moveCoupon(tx, order, now, 'refund');
  await update(tx, 'users', member._id, {
    growth: natural(member.growth - earnedGrowth),
    balanceCents: natural(member.balanceCents + balanceUsedCents), updatedAt: now
  });
  await tx.collection('score_ledgers').add({ data: {
    _id: deterministicId('sld', 'refund', order._id), _openid: order._openid,
    sourceType: 'refund_correction', sourceId: order._id, delta: -earnedScores, growthDelta: -earnedGrowth,
    balanceAfter: member.scores, debtAfter: member.scoreDebt, createdAt: now
  } });
  return 'CORRECTED';
}

module.exports = { checkout, release, settle, freeze, resolveRefund };
