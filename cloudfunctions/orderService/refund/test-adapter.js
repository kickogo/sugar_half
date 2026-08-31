'use strict';

function createTestRefundAdapter(config = {}) {
  const state = config.scriptedQueryState || 'SUCCESS';
  return {
    mode: 'test',
    appId: config.appId || 'test-app-id',
    mchId: config.mchId || 'test-mch-id',
    async createWholeRefund(input) {
      return { providerStatus: 'PROCESSING', providerRefundId: `test_${input.outRefundNo}`.slice(0, 64) };
    },
    async queryByOutRefundNo(outRefundNo) {
      return {
        state,
        outRefundNo,
        outTradeNo: config.outTradeNo,
        transactionId: config.transactionId,
        mchId: config.mchId || 'test-mch-id',
        amountCents: config.amountCents,
        totalCents: config.totalCents,
        currency: config.currency || 'CNY',
        providerRefundId: `test_${outRefundNo}`.slice(0, 64),
        successTime: state === 'SUCCESS' ? new Date().toISOString() : null
      };
    }
  };
}

module.exports = { createTestRefundAdapter };
