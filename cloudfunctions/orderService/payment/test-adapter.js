const crypto = require('crypto');

function createTestPaymentAdapter(config = {}) {
  const appId = config.appId || 'test-app-id';
  const mchId = config.mchId || 'test-mch-id';
  const state = config.scriptedQueryState || 'SUCCESS';
  return {
    mode: 'test',
    appId,
    mchId,
    async createJsapiPayment(input) {
      const suffix = crypto.createHash('sha256').update(input.outTradeNo).digest('hex').slice(0, 20);
      return {
        providerState: 'NOTPAY',
        prepayId: `test_${suffix}`,
        requestPayment: {
          timeStamp: String(Math.floor(Date.now() / 1000)),
          nonceStr: `test-${suffix}`,
          package: `prepay_id=test_${suffix}`,
          signType: 'RSA',
          paySign: `TEST_ONLY_${suffix}`
        }
      };
    },
    async queryByOutTradeNo(outTradeNo) {
      return {
        state,
        outTradeNo,
        transactionId: state === 'SUCCESS' ? `test_tx_${outTradeNo}`.slice(0, 64) : '',
        appId,
        mchId,
        amountCents: config.amountCents,
        currency: config.currency || 'CNY',
        successTime: state === 'SUCCESS' ? new Date().toISOString() : null
      };
    }
  };
}

module.exports = { createTestPaymentAdapter };
