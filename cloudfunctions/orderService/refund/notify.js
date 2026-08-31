'use strict';

const { decryptResource, verifyWechatResponse } = require('../payment/crypto');

const PROVIDER_STATES = new Set(['SUCCESS', 'CLOSED', 'PROCESSING', 'ABNORMAL']);

function notificationError(message, code = 'REFUND_NOTIFICATION_INVALID') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeHeaders(headers) {
  return Object.entries(headers || {}).reduce((result, [key, value]) => {
    result[String(key).toLowerCase()] = value;
    return result;
  }, {});
}

function normalizeNotificationFact(resource) {
  const amount = resource && resource.amount || {};
  return {
    state: resource && resource.refund_status,
    outRefundNo: resource && resource.out_refund_no,
    outTradeNo: resource && resource.out_trade_no,
    transactionId: resource && resource.transaction_id,
    mchId: resource && resource.mchid,
    amountCents: amount.refund,
    totalCents: amount.total,
    currency: amount.currency,
    providerRefundId: resource && resource.refund_id,
    successTime: resource && resource.success_time || null
  };
}

function validateNotificationInput(headers, rawBody, options) {
  if (!rawBody || Buffer.byteLength(rawBody, 'utf8') > options.maxBodyBytes) {
    throw notificationError('Refund notification body is invalid');
  }
  const required = ['wechatpay-timestamp', 'wechatpay-nonce', 'wechatpay-serial', 'wechatpay-signature'];
  if (required.some(name => {
    const value = String(headers[name] || '');
    return !value || value.length > options.maxHeaderLength;
  })) throw notificationError('Refund notification headers are invalid');
  const timestamp = String(headers['wechatpay-timestamp']);
  if (!/^\d{10}$/.test(timestamp)
    || Math.abs(Math.floor(options.now() / 1000) - Number(timestamp)) > options.maxSkewSeconds) {
    throw notificationError('Refund notification timestamp is invalid', 'REFUND_TIMESTAMP_INVALID');
  }
}

function validateNotificationFact(fact, maxFieldLength = 128) {
  const requiredStrings = [fact.state, fact.outRefundNo, fact.outTradeNo, fact.transactionId,
    fact.mchId, fact.currency, fact.providerRefundId];
  if (!PROVIDER_STATES.has(fact.state)
    || requiredStrings.some(value => typeof value !== 'string' || !value || value.length > maxFieldLength)
    || !Number.isSafeInteger(fact.amountCents) || fact.amountCents <= 0
    || !Number.isSafeInteger(fact.totalCents) || fact.totalCents <= 0
    || (fact.successTime != null
      && (typeof fact.successTime !== 'string' || !fact.successTime || fact.successTime.length > maxFieldLength))) {
    throw notificationError('Refund notification resource is invalid');
  }
}

function createRefundNotifyHandler(options) {
  const {
    config,
    convergeByOutRefundNo,
    verify = verifyWechatResponse,
    decrypt = decryptResource,
    now = Date.now,
    maxBodyBytes = 1024 * 1024,
    maxHeaderLength = 2048,
    maxFieldLength = 128,
    maxSkewSeconds = 300,
    recordSecurityEvent = async () => {}
  } = options;

  async function reject(reason) {
    try {
      await recordSecurityEvent({ eventType: 'REFUND_NOTIFICATION_REJECTED', reason, createdAt: now() });
    } catch (_) {
      // Telemetry failures must not change fail-closed notification handling.
    }
  }

  return async function handleNotify(input) {
    const headers = normalizeHeaders(input && input.headers);
    const rawBody = input && typeof input.rawBody === 'string' ? input.rawBody : '';
    try {
      validateNotificationInput(headers, rawBody, { now, maxBodyBytes, maxHeaderLength, maxSkewSeconds });
    } catch (error) {
      await reject(error.code || 'REFUND_NOTIFICATION_INVALID');
      throw error;
    }
    if (!verify(headers, rawBody, config.publicKey, config.publicKeyId)) {
      await reject('REFUND_SIGNATURE_INVALID');
      throw notificationError('Refund notification signature is invalid', 'REFUND_SIGNATURE_INVALID');
    }
    let envelope;
    try { envelope = JSON.parse(rawBody); } catch (_) {
      await reject('REFUND_NOTIFICATION_INVALID');
      throw notificationError('Refund notification body is invalid');
    }
    let resource;
    try { resource = decrypt(envelope.resource, config.apiV3Key); } catch (_) {
      await reject('REFUND_DECRYPTION_FAILED');
      throw notificationError('Refund notification could not be decrypted', 'REFUND_DECRYPTION_FAILED');
    }
    const fact = normalizeNotificationFact(resource);
    try { validateNotificationFact(fact, maxFieldLength); } catch (error) {
      await reject(error.code || 'REFUND_NOTIFICATION_INVALID');
      throw error;
    }
    await convergeByOutRefundNo(fact.outRefundNo, fact, 'refund-notify');
    return { code: 'SUCCESS', message: 'SUCCESS' };
  };
}

module.exports = {
  createRefundNotifyHandler,
  normalizeHeaders,
  normalizeNotificationFact,
  validateNotificationFact,
  validateNotificationInput
};
