'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { rsaSign } = require('../payment/crypto');
const { loadRefundConfig } = require('../refund/config');
const { createRefundNotifyHandler } = require('../refund/notify');
const { createWechatRefundAdapter } = require('../refund/wechat-v3-adapter');

const NOW = 1787924800000;

function rsaPair() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
}

function signedHeaders(rawBody, privateKey, overrides = {}) {
  const timestamp = overrides.timestamp || String(Math.floor(NOW / 1000));
  const nonce = overrides.nonce || 'refund-response-nonce';
  const serial = overrides.serial || 'PUB_KEY_ID_1';
  return {
    'wechatpay-timestamp': timestamp,
    'wechatpay-nonce': nonce,
    'wechatpay-serial': serial,
    'wechatpay-signature': rsaSign(`${timestamp}\n${nonce}\n${rawBody}\n`, privateKey)
  };
}

function encryptResource(value, key, associatedData = 'refund') {
  const nonce = '0123456789ab';
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(nonce));
  cipher.setAAD(Buffer.from(associatedData));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return {
    algorithm: 'AEAD_AES_256_GCM',
    associated_data: associatedData,
    nonce,
    ciphertext: Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64')
  };
}

function providerFact(overrides = {}) {
  return {
    refund_id: 'refund-provider-1',
    out_refund_no: 'wrf_order_1',
    transaction_id: 'transaction-1',
    out_trade_no: 'trade-1',
    channel: 'ORIGINAL',
    user_received_account: 'PAYMENT_USER_ACCOUNT',
    success_time: '2026-08-30T10:00:00+08:00',
    create_time: '2026-08-30T09:00:00+08:00',
    status: 'SUCCESS',
    refund_status: 'SUCCESS',
    funds_account: 'AVAILABLE',
    amount: { total: 1200, refund: 1200, payer_total: 1200, payer_refund: 1200, currency: 'CNY' },
    mchid: '1900000001',
    ...overrides
  };
}

test('refund configuration fails closed but existing convergence can load while feature is off', async () => {
  await assert.rejects(loadRefundConfig({ env: {} }), error => error.code === 'REFUND_DISABLED');
  await assert.rejects(loadRefundConfig({
    env: { WECHAT_REFUND_MODE: 'test', FEATURE_REFUND_ENABLED: 'false' }
  }), error => error.code === 'REFUND_DISABLED');

  const existing = await loadRefundConfig({
    env: { WECHAT_REFUND_MODE: 'test', FEATURE_REFUND_ENABLED: 'false', REFUND_AFTER_SALES_DAYS: '7' },
    forNewRefund: false
  });
  assert.equal(existing.mode, 'test');

  await assert.rejects(loadRefundConfig({
    env: { WECHAT_REFUND_MODE: 'production', FEATURE_REFUND_ENABLED: 'true' }
  }), error => error.code === 'REFUND_CONFIG_INVALID');
  await assert.rejects(loadRefundConfig({
    env: {
      WECHAT_REFUND_MODE: 'test', FEATURE_REFUND_ENABLED: 'true',
      REFUND_AFTER_SALES_DAYS: '0'
    }
  }), error => error.code === 'REFUND_CONFIG_INVALID');
});

test('WeChat refund adapter signs create/query paths and accepts only verified provider facts', async () => {
  const merchant = rsaPair();
  const wechat = rsaPair();
  const config = {
    appId: 'wx-test-app', mchId: '1900000001', merchantSerialNo: 'MERCHANT_SERIAL',
    privateKey: merchant.privateKey, publicKeyId: 'PUB_KEY_ID_1', publicKey: wechat.publicKey,
    notifyUrl: 'https://example.test/refund/notify'
  };
  const requests = [];
  const adapter = createWechatRefundAdapter(config, {
    now: () => NOW,
    nonceFactory: () => 'fixed-refund-nonce',
    transport: async request => {
      requests.push(request);
      const rawBody = JSON.stringify(providerFact());
      return { statusCode: 200, rawBody, headers: signedHeaders(rawBody, wechat.privateKey) };
    }
  });

  const created = await adapter.createWholeRefund({
    outRefundNo: 'wrf_order_1', transactionId: 'transaction-1', outTradeNo: 'trade-1',
    reason: 'whole order refund', amountCents: 1200, totalCents: 1200, currency: 'CNY'
  });
  const queried = await adapter.queryByOutRefundNo('wrf_order_1');

  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].path, '/v3/refund/domestic/refunds');
  assert.match(requests[0].headers.Authorization, /^WECHATPAY2-SHA256-RSA2048 /);
  assert.deepEqual(JSON.parse(requests[0].body).amount, { refund: 1200, total: 1200, currency: 'CNY' });
  assert.equal(requests[1].method, 'GET');
  assert.equal(requests[1].path, '/v3/refund/domestic/refunds/wrf_order_1');
  assert.equal(created.fact.state, 'SUCCESS');
  assert.equal(queried.outRefundNo, 'wrf_order_1');

  const tampered = createWechatRefundAdapter(config, {
    now: () => NOW,
    transport: async () => {
      const rawBody = JSON.stringify(providerFact({ refund_id: 'tampered' }));
      const signedBody = JSON.stringify(providerFact());
      return { statusCode: 200, rawBody, headers: signedHeaders(signedBody, wechat.privateKey) };
    }
  });
  await assert.rejects(tampered.queryByOutRefundNo('wrf_order_1'), error => error.code === 'REFUND_SIGNATURE_INVALID');

  const missingMerchant = createWechatRefundAdapter(config, {
    now: () => NOW,
    transport: async () => {
      const rawBody = JSON.stringify(providerFact({ mchid: undefined }));
      return { statusCode: 200, rawBody, headers: signedHeaders(rawBody, wechat.privateKey) };
    }
  });
  await assert.rejects(missingMerchant.queryByOutRefundNo('wrf_order_1'), error => error.code === 'REFUND_RESPONSE_INVALID');
});

test('pure refund notification verifies raw bytes, decrypts and converges exactly once', async () => {
  const wechat = rsaPair();
  const apiV3Key = 'r'.repeat(32);
  const resource = providerFact();
  const rawBody = JSON.stringify({
    id: 'notify-refund-1', event_type: 'REFUND.SUCCESS', resource: encryptResource(resource, apiV3Key)
  });
  const calls = [];
  const securityEvents = [];
  const handler = createRefundNotifyHandler({
    config: { publicKey: wechat.publicKey, publicKeyId: 'PUB_KEY_ID_1', apiV3Key },
    convergeByOutRefundNo: async (...args) => calls.push(args),
    recordSecurityEvent: async event => securityEvents.push(event),
    now: () => NOW
  });

  const result = await handler({ headers: signedHeaders(rawBody, wechat.privateKey), rawBody });
  assert.deepEqual(result, { code: 'SUCCESS', message: 'SUCCESS' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'wrf_order_1');
  assert.equal(calls[0][1].state, 'SUCCESS');
  assert.equal(calls[0][2], 'refund-notify');

  await assert.rejects(handler({
    headers: signedHeaders(`${rawBody} `, wechat.privateKey), rawBody
  }), error => error.code === 'REFUND_SIGNATURE_INVALID');
  assert.equal(securityEvents.at(-1).reason, 'REFUND_SIGNATURE_INVALID');

  const staleTimestamp = String(Math.floor(NOW / 1000) - 301);
  await assert.rejects(handler({
    headers: signedHeaders(rawBody, wechat.privateKey, { timestamp: staleTimestamp }), rawBody
  }), error => error.code === 'REFUND_TIMESTAMP_INVALID');
  assert.equal(securityEvents.at(-1).reason, 'REFUND_TIMESTAMP_INVALID');
});
