'use strict';

const { assertCents, readCents } = require('./money');
const { AppError } = require('./errors');

function normalizeOrderForRead(order) {
  const deliveryFeeCents = readCents(order, 'deliveryFeeCents', 'deliveryFee', 0);
  const discountCents = order && order.discountCents !== undefined
    ? assertCents(order.discountCents, 'discountCents')
    : 0;
  const hasTotal = Boolean(order && (order.totalPriceCents !== undefined || order.totalPrice !== undefined));
  let subtotalCents;
  let totalPriceCents;
  if (hasTotal) {
    totalPriceCents = readCents(order, 'totalPriceCents', 'totalPrice', 0);
    const inferredSubtotal = assertCents(totalPriceCents + discountCents - deliveryFeeCents, 'subtotalCents');
    subtotalCents = readCents(order, 'subtotalCents', 'subtotal', inferredSubtotal);
  } else {
    subtotalCents = readCents(order, 'subtotalCents', 'subtotal', 0);
    totalPriceCents = assertCents(subtotalCents - discountCents + deliveryFeeCents, 'totalPriceCents');
  }
  if (subtotalCents - discountCents + deliveryFeeCents !== totalPriceCents) {
    throw new AppError('INVALID_ARGUMENT');
  }
  return {
    ...order, subtotalCents, discountCents,
    deliveryFeeCents, totalPriceCents,
    refundStatus: order && typeof order.refundStatus === 'string' ? order.refundStatus : 'NONE',
    statusHistory: Array.isArray(order && order.statusHistory) ? order.statusHistory : [],
    version: Number.isSafeInteger(order && order.version) && order.version >= 0 ? order.version : 0
  };
}

function normalizeUserForRead(user) {
  return {
    ...user,
    memberStatus: user && ['NONE', 'ACTIVE', 'SUSPENDED', 'EXPIRED'].includes(user.memberStatus)
      ? user.memberStatus
      : (user && user.isVIP ? 'ACTIVE' : 'NONE'),
    pointsDebt: Number.isSafeInteger(user && user.pointsDebt) && user.pointsDebt >= 0 ? user.pointsDebt : 0,
    role: 'customer'
  };
}

function normalizeBenefitForRead(benefit) {
  return {
    ...benefit,
    status: benefit && typeof benefit.status === 'string' ? benefit.status : 'ACTIVE',
    ruleVersion: benefit && typeof benefit.ruleVersion === 'string' ? benefit.ruleVersion : null,
    usageRule: benefit && benefit.usageRule && typeof benefit.usageRule === 'object' ? benefit.usageRule : null
  };
}

module.exports = { normalizeOrderForRead, normalizeUserForRead, normalizeBenefitForRead };
