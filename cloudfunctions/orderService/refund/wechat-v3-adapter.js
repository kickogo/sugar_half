'use strict';

const { nodeTransport } = require('../payment/wechat-v3-adapter');
const { buildAuthorization, nonce, verifyWechatResponse } = require('../payment/crypto');

const PROVIDER_STATES = new Set(['SUCCESS', 'CLOSED', 'PROCESSING', 'ABNORMAL']);

function refundError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function header(headers, name) {
  const found = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === name);
  return found ? String(found[1]) : '';
}

function validateFact(response) {
  const amount = response.amount || {};
  if (!PROVIDER_STATES.has(response.status)
    || typeof response.out_refund_no !== 'string' || !response.out_refund_no
    || typeof response.out_trade_no !== 'string' || !response.out_trade_no
    || typeof response.transaction_id !== 'string' || !response.transaction_id
    || typeof response.mchid !== 'string' || !response.mchid
    || typeof response.refund_id !== 'string' || !response.refund_id
    || !Number.isSafeInteger(amount.refund) || amount.refund <= 0
    || !Number.isSafeInteger(amount.total) || amount.total <= 0
    || typeof amount.currency !== 'string' || !amount.currency) {
    throw refundError('REFUND_RESPONSE_INVALID', 'WeChat refund response is invalid');
  }
  return {
    state: response.status,
    outRefundNo: response.out_refund_no,
    outTradeNo: response.out_trade_no,
    transactionId: response.transaction_id,
    mchId: response.mchid,
    amountCents: amount.refund,
    totalCents: amount.total,
    currency: amount.currency,
    providerRefundId: response.refund_id,
    successTime: response.success_time || null
  };
}

function createWechatRefundAdapter(config, options = {}) {
  const transport = options.transport || nodeTransport;
  const now = options.now || Date.now;
  const nonceFactory = options.nonceFactory || nonce;

  async function request(method, path, payload) {
    const body = payload ? JSON.stringify(payload) : '';
    const timestamp = String(Math.floor(now() / 1000));
    const nonceStr = nonceFactory();
    const authorization = buildAuthorization({
      method,
      url: path,
      body,
      mchId: config.mchId,
      serialNo: config.merchantSerialNo,
      privateKey: config.privateKey,
      timestamp,
      nonceStr
    });
    const response = await transport({
      method,
      path,
      body,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: authorization }
    });
    if (!response || !Number.isInteger(response.statusCode) || typeof response.rawBody !== 'string') {
      throw refundError('REFUND_RESPONSE_INVALID', 'WeChat refund response metadata is invalid');
    }
    if (!verifyWechatResponse(response.headers || {}, response.rawBody, config.publicKey, config.publicKeyId)) {
      throw refundError('REFUND_SIGNATURE_INVALID', 'WeChat refund response signature is invalid');
    }
    const responseTimestamp = header(response.headers, 'wechatpay-timestamp');
    if (!/^\d{10}$/.test(responseTimestamp)
      || Math.abs(Math.floor(now() / 1000) - Number(responseTimestamp)) > 300) {
      throw refundError('REFUND_TIMESTAMP_INVALID', 'WeChat refund response timestamp is invalid');
    }
    let parsed;
    try { parsed = JSON.parse(response.rawBody || '{}'); } catch (_) {
      throw refundError('REFUND_RESPONSE_INVALID', 'WeChat refund response body is invalid');
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw refundError('REFUND_PROVIDER_ERROR', parsed.message || 'WeChat refund request failed');
    }
    return parsed;
  }

  return {
    mode: 'production',
    appId: config.appId,
    mchId: config.mchId,
    async createWholeRefund(input) {
      const response = await request('POST', '/v3/refund/domestic/refunds', {
        transaction_id: input.transactionId,
        out_refund_no: input.outRefundNo,
        reason: input.reason,
        notify_url: config.notifyUrl,
        amount: { refund: input.amountCents, total: input.totalCents, currency: input.currency }
      });
      const fact = validateFact(response, config);
      return { providerStatus: fact.state, providerRefundId: fact.providerRefundId, fact };
    },
    async queryByOutRefundNo(outRefundNo) {
      const response = await request('GET', `/v3/refund/domestic/refunds/${encodeURIComponent(outRefundNo)}`);
      return validateFact(response, config);
    }
  };
}

module.exports = { PROVIDER_STATES, createWechatRefundAdapter, validateFact };
