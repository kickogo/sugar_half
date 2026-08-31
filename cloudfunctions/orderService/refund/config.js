'use strict';

const { loadPaymentConfig, valueIsConfigured } = require('../payment/config');

class RefundConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RefundConfigError';
    this.code = code;
  }
}

function canonicalHttpsUrl(value, field) {
  let parsed;
  try { parsed = new URL(value); } catch (_) {
    throw new RefundConfigError('REFUND_CONFIG_INVALID', `${field} is invalid`);
  }
  if (parsed.protocol !== 'https:' || parsed.search || parsed.hash || parsed.toString() !== value) {
    throw new RefundConfigError('REFUND_CONFIG_INVALID', `${field} must be a canonical HTTPS URL`);
  }
  return value;
}

async function loadRefundConfig(options = {}) {
  const env = options.env || process.env;
  const mode = options.mode || env.WECHAT_REFUND_MODE || 'disabled';
  const forNewRefund = options.forNewRefund !== false;
  if (!['test', 'production'].includes(mode)) {
    throw new RefundConfigError('REFUND_DISABLED', 'Refunds are disabled');
  }
  if (forNewRefund && env.FEATURE_REFUND_ENABLED !== 'true') {
    throw new RefundConfigError('REFUND_DISABLED', 'Refunds are disabled');
  }
  const configuredDays = Number(env.REFUND_AFTER_SALES_DAYS);
  const afterSalesDays = Number.isSafeInteger(configuredDays) ? configuredDays : 7;
  if (forNewRefund && (afterSalesDays < 1 || afterSalesDays > 365)) {
    throw new RefundConfigError('REFUND_CONFIG_INVALID', 'The refund after-sales window is invalid');
  }
  if (mode === 'test') {
    return {
      mode,
      appId: env.WECHAT_PAY_APP_ID || 'test-app-id',
      mchId: env.WECHAT_PAY_MCH_ID || 'test-mch-id',
      notifyUrl: valueIsConfigured(env.WECHAT_REFUND_NOTIFY_URL)
        ? env.WECHAT_REFUND_NOTIFY_URL
        : 'https://example.test/refund-notify',
      afterSalesDays,
      scriptedQueryState: env.TEST_REFUND_QUERY_STATE || 'SUCCESS'
    };
  }
  if (!valueIsConfigured(env.WECHAT_REFUND_NOTIFY_URL)) {
    throw new RefundConfigError('REFUND_CONFIG_INVALID', 'The refund notification URL is missing');
  }
  let payment;
  try {
    payment = await loadPaymentConfig({
      env,
      mode: 'production',
      forNewPayment: false,
      secretResolver: options.secretResolver
    });
  } catch (_) {
    throw new RefundConfigError('REFUND_CONFIG_INVALID', 'WeChat Pay refund credentials are invalid');
  }
  return {
    ...payment,
    notifyUrl: canonicalHttpsUrl(env.WECHAT_REFUND_NOTIFY_URL, 'WECHAT_REFUND_NOTIFY_URL'),
    afterSalesDays
  };
}

module.exports = { RefundConfigError, loadRefundConfig };
