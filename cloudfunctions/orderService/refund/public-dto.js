'use strict';

function customerRefund(refund, canRequest = false) {
  if (!refund) return { status: 'NONE', canRequest };
  return {
    refundId: refund._id || refund.refundId,
    status: refund.status,
    amountCents: refund.amountCents,
    currency: refund.currency,
    requestReason: refund.requestReason || null,
    safeRejectReason: refund.safeRejectReason || null,
    requestedAt: refund.requestedAt,
    reviewedAt: refund.reviewedAt || null,
    succeededAt: refund.succeededAt || null,
    updatedAt: refund.updatedAt,
    canRequest: false
  };
}

function staffRefund(refund) {
  return {
    ...customerRefund(refund, false),
    orderId: refund.orderId,
    providerStatus: refund.providerStatus || null,
    manualReview: Boolean(refund.manualReview),
    version: refund.version,
    errorCategory: refund.errorCategory || null,
    reviewerRole: refund.reviewerRole || null
  };
}

module.exports = { customerRefund, staffRefund };
