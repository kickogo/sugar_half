const https = require('https');
const {
  buildAuthorization,
  buildMiniProgramPayment,
  nonce,
  verifyWechatResponse
} = require('./crypto');

const PROVIDER_STATES = new Set(['SUCCESS', 'REFUND', 'NOTPAY', 'CLOSED', 'REVOKED', 'USERPAYING', 'PAYERROR']);

function paymentError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function responseHeader(headers, name) {
  const match = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === name);
  return match ? String(match[1]) : '';
}

function validateQueryResponse(response) {
  const stringFields = [response.trade_state, response.out_trade_no, response.appid, response.mchid,
    response.amount && response.amount.currency];
  if (!PROVIDER_STATES.has(response.trade_state)
    || stringFields.some(value => typeof value !== 'string' || !value || value.length > 128)
    || (response.transaction_id && (typeof response.transaction_id !== 'string' || response.transaction_id.length > 128))
    || (response.success_time != null
      && (typeof response.success_time !== 'string' || !response.success_time || response.success_time.length > 128))
    || !Number.isSafeInteger(response.amount && response.amount.total)
    || response.amount.total <= 0) {
    throw paymentError('PAYMENT_RESPONSE_INVALID', 'WeChat Pay query response is invalid');
  }
}

function nodeTransport({ method, path, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname: 'api.mch.weixin.qq.com', method, path, headers, timeout: 10000 }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, rawBody: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('WeChat Pay request timed out')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function createWechatV3Adapter(config, options = {}) {
  const transport = options.transport || nodeTransport;
  const now = options.now || Date.now;
  const nonceFactory = options.nonceFactory || nonce;
  const maxResponseSkewSeconds = options.maxResponseSkewSeconds || 300;

  async function request(method, requestPath, payload) {
    const body = payload ? JSON.stringify(payload) : '';
    const timestamp = String(Math.floor(now() / 1000));
    const nonceStr = nonceFactory();
    const authorization = buildAuthorization({
      method,
      url: requestPath,
      body,
      mchId: config.mchId,
      serialNo: config.merchantSerialNo,
      privateKey: config.privateKey,
      timestamp,
      nonceStr
    });
    const response = await transport({
      method,
      path: requestPath,
      body,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: authorization }
    });
    if (!response || !Number.isInteger(response.statusCode) || typeof response.rawBody !== 'string') {
      throw paymentError('PAYMENT_RESPONSE_INVALID', 'WeChat Pay response metadata is invalid');
    }
    if (!verifyWechatResponse(response.headers || {}, response.rawBody || '', config.publicKey, config.publicKeyId)) {
      throw paymentError('PAYMENT_SIGNATURE_INVALID', 'WeChat Pay response signature verification failed');
    }
    const responseTimestamp = responseHeader(response.headers, 'wechatpay-timestamp');
    if (!/^\d{10}$/.test(responseTimestamp)
      || Math.abs(Math.floor(now() / 1000) - Number(responseTimestamp)) > maxResponseSkewSeconds) {
      throw paymentError('PAYMENT_TIMESTAMP_INVALID', 'WeChat Pay response timestamp is invalid');
    }
    let parsed = {};
    try { parsed = response.rawBody ? JSON.parse(response.rawBody) : {}; } catch (error) {
      error.code = 'PAYMENT_RESPONSE_INVALID';
      throw error;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw paymentError('PAYMENT_PROVIDER_ERROR', parsed.message || 'WeChat Pay request failed');
    }
    return parsed;
  }

  return {
    mode: 'production',
    appId: config.appId,
    mchId: config.mchId,
    async createJsapiPayment(input) {
      const response = await request('POST', '/v3/pay/transactions/jsapi', {
        appid: config.appId,
        mchid: config.mchId,
        description: input.description,
        out_trade_no: input.outTradeNo,
        notify_url: config.notifyUrl,
        amount: { total: input.amountCents, currency: input.currency },
        payer: { openid: input.openid },
        attach: input.attemptId
      });
      if (typeof response.prepay_id !== 'string' || !response.prepay_id || response.prepay_id.length > 128) {
        throw paymentError('PAYMENT_RESPONSE_INVALID', 'WeChat Pay did not return a valid prepay_id');
      }
      return {
        providerState: 'NOTPAY',
        prepayId: response.prepay_id,
        requestPayment: buildMiniProgramPayment({
          appId: config.appId,
          prepayId: response.prepay_id,
          privateKey: config.privateKey,
          now,
          nonceFactory
        })
      };
    },
    async queryByOutTradeNo(outTradeNo) {
      const encoded = encodeURIComponent(outTradeNo);
      const response = await request('GET', `/v3/pay/transactions/out-trade-no/${encoded}?mchid=${encodeURIComponent(config.mchId)}`);
      validateQueryResponse(response);
      return {
        state: response.trade_state,
        outTradeNo: response.out_trade_no,
        transactionId: response.transaction_id || '',
        appId: response.appid,
        mchId: response.mchid,
        amountCents: response.amount && response.amount.total,
        currency: response.amount && response.amount.currency,
        successTime: response.success_time || null
      };
    }
  };
}

module.exports = { createWechatV3Adapter, nodeTransport, validateQueryResponse };
