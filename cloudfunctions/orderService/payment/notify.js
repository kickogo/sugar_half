const { decryptResource, verifyWechatResponse } = require('./crypto');

const PROVIDER_STATES = new Set(['SUCCESS', 'REFUND', 'NOTPAY', 'CLOSED', 'REVOKED', 'USERPAYING', 'PAYERROR']);

function normalizeNotificationFact(resource) {
  return {
    state: resource.trade_state,
    outTradeNo: resource.out_trade_no,
    transactionId: resource.transaction_id || '',
    appId: resource.appid,
    mchId: resource.mchid,
    amountCents: resource.amount && resource.amount.total,
    currency: resource.amount && resource.amount.currency,
    successTime: resource.success_time || null
  };
}

function notificationError(message, code = 'PAYMENT_NOTIFICATION_INVALID') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeHeaders(headers) {
  return Object.entries(headers || {}).reduce((normalized, [key, value]) => {
    normalized[String(key).toLowerCase()] = value;
    return normalized;
  }, {});
}

function validateNotificationInput(headers, rawBody, options) {
  if (!rawBody || Buffer.byteLength(rawBody, 'utf8') > options.maxBodyBytes) {
    throw notificationError('Payment notification body is invalid');
  }
  const requiredHeaders = ['wechatpay-timestamp', 'wechatpay-nonce', 'wechatpay-serial', 'wechatpay-signature'];
  if (requiredHeaders.some(name => {
    const value = String(headers[name] || '');
    return !value || value.length > options.maxHeaderLength;
  })) throw notificationError('Payment notification headers are invalid');
  const timestamp = String(headers['wechatpay-timestamp']);
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Math.floor(options.now() / 1000) - Number(timestamp)) > options.maxSkewSeconds) {
    throw notificationError('Payment notification timestamp is invalid', 'PAYMENT_TIMESTAMP_INVALID');
  }
}

function validateNotificationFact(fact, maxFieldLength) {
  const fields = [fact.state, fact.outTradeNo, fact.appId, fact.mchId, fact.currency];
  if (!PROVIDER_STATES.has(fact.state)
    || fields.some(value => typeof value !== 'string' || !value || value.length > maxFieldLength)
    || (fact.transactionId && (typeof fact.transactionId !== 'string' || fact.transactionId.length > maxFieldLength))
    || (fact.successTime != null
      && (typeof fact.successTime !== 'string' || !fact.successTime || fact.successTime.length > maxFieldLength))
    || !Number.isSafeInteger(fact.amountCents)
    || fact.amountCents <= 0) {
    throw notificationError('Payment notification resource is invalid');
  }
}

function createNotifyHandler(options) {
  const {
    config,
    convergeByOutTradeNo,
    verify = verifyWechatResponse,
    decrypt = decryptResource,
    now = Date.now,
    maxBodyBytes = 1024 * 1024,
    maxHeaderLength = 2048,
    maxFieldLength = 128,
    maxSkewSeconds = 300,
    recordSecurityEvent = async () => {}
  } = options;
  async function rejectSecurityEvent(reason) {
    try {
      await recordSecurityEvent({
        eventType: 'PAYMENT_NOTIFICATION_REJECTED',
        reason,
        createdAt: now()
      });
    } catch (_) {
      // Security telemetry must not change fail-closed notification handling.
    }
  }
  return async function handleNotify(input) {
    const headers = normalizeHeaders(input && input.headers);
    const rawBody = input && typeof input.rawBody === 'string' ? input.rawBody : '';
    try {
      validateNotificationInput(headers, rawBody, { now, maxBodyBytes, maxHeaderLength, maxSkewSeconds });
    } catch (error) {
      await rejectSecurityEvent(error.code || 'PAYMENT_NOTIFICATION_INVALID');
      throw error;
    }
    if (!verify(headers, rawBody, config.publicKey, config.publicKeyId)) {
      await rejectSecurityEvent('PAYMENT_SIGNATURE_INVALID');
      throw notificationError('Payment notification signature is invalid', 'PAYMENT_SIGNATURE_INVALID');
    }
    let envelope;
    try { envelope = JSON.parse(rawBody); } catch (_) {
      await rejectSecurityEvent('PAYMENT_NOTIFICATION_INVALID');
      throw notificationError('Payment notification body is invalid');
    }
    let resource;
    try {
      resource = decrypt(envelope.resource, config.apiV3Key);
    } catch (_) {
      await rejectSecurityEvent('PAYMENT_DECRYPTION_FAILED');
      throw notificationError('Payment notification resource could not be decrypted', 'PAYMENT_DECRYPTION_FAILED');
    }
    const fact = normalizeNotificationFact(resource);
    try {
      validateNotificationFact(fact, maxFieldLength);
    } catch (error) {
      await rejectSecurityEvent(error.code || 'PAYMENT_NOTIFICATION_INVALID');
      throw error;
    }
    await convergeByOutTradeNo(fact.outTradeNo, fact, 'payment-notify');
    return { code: 'SUCCESS', message: '成功' };
  };
}

module.exports = {
  createNotifyHandler,
  normalizeHeaders,
  normalizeNotificationFact,
  validateNotificationFact,
  validateNotificationInput
};
