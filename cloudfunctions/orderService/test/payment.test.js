'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadPaymentConfig } = require('../payment/config');
const {
  decryptResource,
  rsaSign,
  rsaVerify,
  verifyWechatResponse
} = require('../payment/crypto');
const { createNotifyHandler } = require('../payment/notify');
const { createPaymentService } = require('../payment/service');
const { createWechatV3Adapter } = require('../payment/wechat-v3-adapter');
const { BusinessError, deterministicId, eventDocumentId, validateId, validateRequestId } = require('../core');
const { createFakeCloud } = require('../../../test/support/fakeCloud');

function rsaPair() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
}

function signedHeaders(rawBody, privateKey, serial = 'PUB_KEY_ID_1') {
  const timestamp = '1787924800';
  const nonce = 'response-nonce';
  return {
    'wechatpay-timestamp': timestamp,
    'wechatpay-nonce': nonce,
    'wechatpay-serial': serial,
    'wechatpay-signature': rsaSign(`${timestamp}\n${nonce}\n${rawBody}\n`, privateKey)
  };
}

function encryptResource(value, key, associatedData = 'transaction') {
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

function prepayResult(id = 'prepay-1') {
  return {
    providerState: 'NOTPAY',
    prepayId: id,
    requestPayment: { timeStamp: '1', nonceStr: 'n', package: `prepay_id=${id}`, signType: 'RSA', paySign: 's' }
  };
}

function paymentServiceFixture(createJsapiPayment, overrides = {}) {
  const expiresAt = Date.now() + 60_000;
  const cloud = createFakeCloud({
    orders: [{
      _id: 'ord_payment_1', _openid: 'owner-a', status: 'PENDING_PAY', totalPriceCents: 100,
      expiresAt, items: [{ goodsId: 'goods-1', quantity: 1 }], statusHistory: [], version: 1
    }],
    goods: [{ _id: 'goods-1', buyCount: 0 }],
    payment_attempts: [], order_notifications: [], outbox: [], security_events: []
  }, { openid: 'owner-a' });
  const adapter = {
    mode: 'test', appId: 'test-app-id', mchId: 'test-mch-id',
    createJsapiPayment,
    queryByOutTradeNo: overrides.queryByOutTradeNo || (async outTradeNo => ({
      state: 'SUCCESS', outTradeNo, transactionId: 'transaction-1', appId: 'test-app-id',
      mchId: 'test-mch-id', amountCents: 100, currency: 'CNY'
    }))
  };
  const env = { WECHAT_PAY_MODE: 'test', FEATURE_PAYMENT_ENABLED: 'true' };
  return {
    db: cloud._database,
    env,
    service: createPaymentService({
      db: cloud._database,
      command: cloud._database.command,
      BusinessError,
      deterministicId,
      eventDocumentId,
      validateId,
      validateRequestId,
      env,
      adapterFactory: () => adapter,
      now: overrides.now || Date.now
    })
  };
}

test('payment configuration fails closed and resolves production secrets only by reference', async () => {
  await assert.rejects(
    loadPaymentConfig({ env: {} }),
    error => error.code === 'PAYMENT_DISABLED'
  );
  await assert.rejects(
    loadPaymentConfig({ env: { WECHAT_PAY_MODE: 'production', FEATURE_PAYMENT_ENABLED: 'true' } }),
    error => error.code === 'PAYMENT_CONFIG_INVALID' && !String(error.message).includes('test')
  );

  const merchant = rsaPair();
  const wechat = rsaPair();
  const refs = {
    merchant_private_ref: merchant.privateKey,
    api_v3_ref: 'k'.repeat(32),
    wechat_public_ref: wechat.publicKey
  };
  const seen = [];
  const env = {
    WECHAT_PAY_MODE: 'production',
    FEATURE_PAYMENT_ENABLED: 'true',
    WECHAT_PAY_APP_ID: 'wx-test-app',
    WECHAT_PAY_MCH_ID: '1900000001',
    WECHAT_PAY_MCH_CERT_SERIAL_NO: 'MERCHANT_SERIAL',
    WECHAT_PAY_MCH_PRIVATE_KEY_REF: 'merchant_private_ref',
    WECHAT_PAY_API_V3_KEY_REF: 'api_v3_ref',
    WECHAT_PAY_VERIFY_MODE: 'public_key',
    WECHAT_PAY_PUBLIC_KEY_ID: 'PUB_KEY_ID_1',
    WECHAT_PAY_PUBLIC_KEY_REF: 'wechat_public_ref',
    WECHAT_PAY_NOTIFY_URL: 'https://example.test/payment/notify'
  };
  const config = await loadPaymentConfig({
    env,
    secretResolver: async reference => {
      seen.push(reference);
      return refs[reference];
    }
  });
  assert.deepEqual(seen.sort(), Object.keys(refs).sort());
  assert.equal(config.privateKey, merchant.privateKey);
  assert.equal(config.apiV3Key, 'k'.repeat(32));

  await assert.rejects(
    loadPaymentConfig({
      env: { ...env, FEATURE_PAYMENT_ENABLED: 'false' },
      secretResolver: async reference => refs[reference]
    }),
    error => error.code === 'PAYMENT_DISABLED'
  );
  const queryConfig = await loadPaymentConfig({
    env: { ...env, FEATURE_PAYMENT_ENABLED: 'false' },
    forNewPayment: false,
    secretResolver: async reference => refs[reference]
  });
  assert.equal(queryConfig.mode, 'production');

  await assert.rejects(
    loadPaymentConfig({
      env,
      secretResolver: async reference => reference === 'merchant_private_ref' ? 'not-a-private-key' : refs[reference]
    }),
    error => error.code === 'PAYMENT_CONFIG_INVALID' && !String(error.message).includes('not-a-private-key')
  );
  await assert.rejects(
    loadPaymentConfig({
      env,
      secretResolver: async reference => reference === 'wechat_public_ref' ? 'not-a-public-key' : refs[reference]
    }),
    error => error.code === 'PAYMENT_CONFIG_INVALID' && !String(error.message).includes('not-a-public-key')
  );
});

test('RSA verification and AES-GCM notification decryption reject tampering', () => {
  const pair = rsaPair();
  const message = 'wechat-pay-message';
  const signature = rsaSign(message, pair.privateKey);
  assert.equal(rsaVerify(message, signature, pair.publicKey), true);
  assert.equal(rsaVerify(`${message}-tampered`, signature, pair.publicKey), false);

  const apiV3Key = 'a'.repeat(32);
  const fact = { out_trade_no: 'wx-order-1', amount: { total: 100, currency: 'CNY' } };
  const resource = encryptResource(fact, apiV3Key);
  assert.deepEqual(decryptResource(resource, apiV3Key), fact);
  assert.throws(() => decryptResource({ ...resource, associated_data: 'tampered' }, apiV3Key));
  assert.throws(() => decryptResource({ ...resource, algorithm: 'AES_CBC' }, apiV3Key));
  assert.throws(() => decryptResource(resource, 'too-short'));
  assert.equal(rsaVerify(message, 'not-base64', 'not-a-public-key'), false);
});

test('WeChat v3 adapter signs requests, verifies responses and creates valid mini payment signature', async () => {
  const merchant = rsaPair();
  const wechat = rsaPair();
  const config = {
    appId: 'wx-test-app',
    mchId: '1900000001',
    merchantSerialNo: 'MERCHANT_SERIAL',
    privateKey: merchant.privateKey,
    publicKeyId: 'PUB_KEY_ID_1',
    publicKey: wechat.publicKey,
    notifyUrl: 'https://example.test/payment/notify'
  };
  const requests = [];
  const adapter = createWechatV3Adapter(config, {
    now: () => 1787924800000,
    nonceFactory: () => 'fixed-nonce',
    transport: async request => {
      requests.push(request);
      const rawBody = JSON.stringify({ prepay_id: 'wx-prepay-id' });
      return { statusCode: 200, rawBody, headers: signedHeaders(rawBody, wechat.privateKey) };
    }
  });
  const result = await adapter.createJsapiPayment({
    attemptId: 'pat_1',
    outTradeNo: 'wx_order_1',
    description: 'Order 1',
    amountCents: 100,
    currency: 'CNY',
    openid: 'trusted-openid'
  });

  assert.match(requests[0].headers.Authorization, /^WECHATPAY2-SHA256-RSA2048 /);
  assert.deepEqual(JSON.parse(requests[0].body).payer, { openid: 'trusted-openid' });
  const paymentMessage = `${config.appId}\n${result.requestPayment.timeStamp}\n${result.requestPayment.nonceStr}\n${result.requestPayment.package}\n`;
  assert.equal(rsaVerify(paymentMessage, result.requestPayment.paySign, merchant.publicKey), true);

  const rawBody = JSON.stringify({ prepay_id: 'wx-prepay-id' });
  assert.equal(verifyWechatResponse(signedHeaders(rawBody, wechat.privateKey), rawBody, wechat.publicKey, 'PUB_KEY_ID_1'), true);
  const upperCaseHeaders = Object.fromEntries(Object.entries(signedHeaders(rawBody, wechat.privateKey))
    .map(([key, value]) => [key.toUpperCase(), value]));
  assert.equal(verifyWechatResponse(upperCaseHeaders, rawBody, wechat.publicKey, 'PUB_KEY_ID_1'), true);
  assert.equal(verifyWechatResponse(signedHeaders(rawBody, wechat.privateKey, 'WRONG_KEY'), rawBody, wechat.publicKey, 'PUB_KEY_ID_1'), false);
});

test('WeChat v3 adapter rejects stale, malformed and unrecognized signed responses', async () => {
  const merchant = rsaPair();
  const wechat = rsaPair();
  const config = {
    appId: 'wx-test-app', mchId: '1900000001', merchantSerialNo: 'MERCHANT_SERIAL',
    privateKey: merchant.privateKey, publicKeyId: 'PUB_KEY_ID_1', publicKey: wechat.publicKey,
    notifyUrl: 'https://example.test/payment/notify'
  };
  const create = transport => createWechatV3Adapter(config, {
    now: () => 1787924800000,
    nonceFactory: () => 'fixed-nonce',
    transport
  });
  await assert.rejects(
    create(async () => ({ statusCode: undefined, rawBody: '{}', headers: {} })).createJsapiPayment({}),
    error => error.code === 'PAYMENT_RESPONSE_INVALID'
  );
  const staleBody = JSON.stringify({ prepay_id: 'prepay-stale' });
  const staleHeaders = signedHeaders(staleBody, wechat.privateKey);
  staleHeaders['wechatpay-timestamp'] = '1787920000';
  staleHeaders['wechatpay-signature'] = rsaSign(`1787920000\nresponse-nonce\n${staleBody}\n`, wechat.privateKey);
  await assert.rejects(
    create(async () => ({ statusCode: 200, rawBody: staleBody, headers: staleHeaders })).createJsapiPayment({}),
    error => error.code === 'PAYMENT_TIMESTAMP_INVALID'
  );
  const invalidQuery = JSON.stringify({
    trade_state: 'UNRECOGNIZED', out_trade_no: 'wx_1', appid: config.appId, mchid: config.mchId,
    amount: { total: 100, currency: 'CNY' }
  });
  await assert.rejects(
    create(async () => ({ statusCode: 200, rawBody: invalidQuery, headers: signedHeaders(invalidQuery, wechat.privateKey) }))
      .queryByOutTradeNo('wx_1'),
    error => error.code === 'PAYMENT_RESPONSE_INVALID'
  );
  const invalidSuccessTime = JSON.stringify({
    trade_state: 'SUCCESS', out_trade_no: 'wx_1', transaction_id: 'transaction-1',
    appid: config.appId, mchid: config.mchId, amount: { total: 100, currency: 'CNY' },
    success_time: { forged: true }
  });
  await assert.rejects(
    create(async () => ({
      statusCode: 200,
      rawBody: invalidSuccessTime,
      headers: signedHeaders(invalidSuccessTime, wechat.privateKey)
    })).queryByOutTradeNo('wx_1'),
    error => error.code === 'PAYMENT_RESPONSE_INVALID'
  );
});

test('pure notify handler verifies raw body, decrypts and converges without client identity', async () => {
  const wechat = rsaPair();
  const apiV3Key = 'z'.repeat(32);
  const providerFact = {
    trade_state: 'SUCCESS',
    out_trade_no: 'wx_order_1',
    transaction_id: 'provider_transaction_1',
    appid: 'wx-test-app',
    mchid: '1900000001',
    amount: { total: 100, currency: 'CNY' },
    success_time: '2026-08-29T12:00:00+08:00'
  };
  const rawBody = JSON.stringify({ resource: encryptResource(providerFact, apiV3Key) });
  const converged = [];
  const securityEvents = [];
  const handler = createNotifyHandler({
    config: { apiV3Key, publicKey: wechat.publicKey, publicKeyId: 'PUB_KEY_ID_1' },
    convergeByOutTradeNo: async (...args) => converged.push(args),
    now: () => 1787924800000,
    recordSecurityEvent: async event => securityEvents.push(event)
  });

  const result = await handler({ headers: signedHeaders(rawBody, wechat.privateKey), rawBody });
  assert.deepEqual(result, { code: 'SUCCESS', message: '成功' });
  assert.equal(converged.length, 1);
  assert.equal(converged[0][0], providerFact.out_trade_no);
  assert.equal(converged[0][1].amountCents, 100);
  assert.equal(converged[0][2], 'payment-notify');
  await assert.rejects(
    handler({ headers: signedHeaders(`${rawBody} `, wechat.privateKey), rawBody }),
    error => error.code === 'PAYMENT_SIGNATURE_INVALID'
  );
  assert.equal(securityEvents.at(-1).reason, 'PAYMENT_SIGNATURE_INVALID');
  await assert.rejects(
    handler({ headers: { ...signedHeaders(rawBody, wechat.privateKey), 'wechatpay-timestamp': '1787920000' }, rawBody }),
    error => error.code === 'PAYMENT_TIMESTAMP_INVALID'
  );
  assert.equal(securityEvents.at(-1).reason, 'PAYMENT_TIMESTAMP_INVALID');
  const tamperedEnvelope = JSON.stringify({ resource: { ...encryptResource(providerFact, apiV3Key), ciphertext: 'invalid' } });
  await assert.rejects(
    handler({ headers: signedHeaders(tamperedEnvelope, wechat.privateKey), rawBody: tamperedEnvelope }),
    error => error.code === 'PAYMENT_DECRYPTION_FAILED'
  );
  assert.equal(securityEvents.at(-1).reason, 'PAYMENT_DECRYPTION_FAILED');
  await assert.rejects(
    createNotifyHandler({
      config: { apiV3Key, publicKey: wechat.publicKey, publicKeyId: 'PUB_KEY_ID_1' },
      convergeByOutTradeNo: async () => {},
      now: () => 1787924800000,
      maxBodyBytes: 16
    })({ headers: signedHeaders(rawBody, wechat.privateKey), rawBody }),
    error => error.code === 'PAYMENT_NOTIFICATION_INVALID'
  );
});

test('unknown create timeout keeps one queryable attempt and later query confirms it', async () => {
  const { db, service } = paymentServiceFixture(async () => { throw new Error('network timeout'); });
  const event = { orderId: 'ord_payment_1', requestId: 'payment_request_1234' };
  const first = await service.createPayment(event, 'owner-a');
  const replay = await service.createPayment(event, 'owner-a');
  assert.equal(first.state, 'PENDING');
  assert.equal(replay.attemptId, first.attemptId);
  assert.equal(db.dump('payment_attempts').length, 1);
  assert.equal(db.dump('payment_attempts')[0].status, 'CREATING');
  assert.equal(db.dump('payment_attempts')[0].providerState, 'UNKNOWN');

  const confirmed = await service.queryPayment({ attemptId: first.attemptId }, 'owner-a');
  assert.equal(confirmed.state, 'CONFIRMED');
  assert.equal(db.dump('orders')[0].status, 'PAID');
  assert.equal(db.dump('goods')[0].buyCount, 1);
});

test('feature flag blocks only new attempts while an existing attempt can replay and converge', async () => {
  const { env, service } = paymentServiceFixture(async () => ({
    providerState: 'NOTPAY', prepayId: 'prepay-existing',
    requestPayment: { timeStamp: '1', nonceStr: 'n', package: 'prepay_id=prepay-existing', signType: 'RSA', paySign: 's' }
  }));
  const event = { orderId: 'ord_payment_1', requestId: 'payment_request_existing' };
  const created = await service.createPayment(event, 'owner-a');
  env.FEATURE_PAYMENT_ENABLED = 'false';
  const replay = await service.createPayment(event, 'owner-a');
  assert.equal(replay.attemptId, created.attemptId);
  assert.equal(replay.idempotentReplay, true);
  const confirmed = await service.queryPayment({ attemptId: created.attemptId }, 'owner-a');
  assert.equal(confirmed.state, 'CONFIRMED');
});

test('provider create response cannot regress a concurrently confirmed attempt', async () => {
  let releaseCreate;
  const providerResponse = new Promise(resolve => { releaseCreate = resolve; });
  const { db, service } = paymentServiceFixture(() => providerResponse);
  const creating = service.createPayment({ orderId: 'ord_payment_1', requestId: 'payment_request_5678' }, 'owner-a');
  while (!db.dump('payment_attempts').length) await new Promise(resolve => setImmediate(resolve));
  const attempt = db.dump('payment_attempts')[0];
  await service.converge(attempt.attemptId, {
    state: 'SUCCESS', outTradeNo: attempt.outTradeNo, transactionId: 'transaction-race',
    appId: attempt.appId, mchId: attempt.mchId, amountCents: attempt.amountCents, currency: attempt.currency
  }, 'payment-notify');
  releaseCreate({
    providerState: 'NOTPAY', prepayId: 'late-prepay',
    requestPayment: { timeStamp: '1', nonceStr: 'n', package: 'prepay_id=late-prepay', signType: 'RSA', paySign: 's' }
  });
  const result = await creating;
  assert.equal(result.state, 'CONFIRMED');
  assert.equal(db.dump('payment_attempts')[0].status, 'CONFIRMED');
  assert.equal(db.dump('goods')[0].buyCount, 1);
});

test('confirmed attempt replays after order leaves payable state', async () => {
  const { db, service } = paymentServiceFixture(async () => prepayResult());
  const event = { orderId: 'ord_payment_1', requestId: 'payment_request_confirmed' };
  const created = await service.createPayment(event, 'owner-a');
  const confirmed = await service.queryPayment({ attemptId: created.attemptId }, 'owner-a');
  const replay = await service.createPayment(event, 'owner-a');
  assert.equal(confirmed.state, 'CONFIRMED');
  assert.equal(replay.state, 'CONFIRMED');
  assert.equal(replay.idempotentReplay, true);
  assert.equal(db.dump('payment_attempts').length, 1);
});

test('concurrent different request ids create at most one active attempt and one provider prepay', async () => {
  let providerCalls = 0;
  let releaseProvider;
  const providerResponse = new Promise(resolve => { releaseProvider = resolve; });
  const { db, service } = paymentServiceFixture(async () => {
    providerCalls += 1;
    return providerResponse;
  });
  const first = service.createPayment({ orderId: 'ord_payment_1', requestId: 'payment_request_race_a' }, 'owner-a');
  const second = service.createPayment({ orderId: 'ord_payment_1', requestId: 'payment_request_race_b' }, 'owner-a');
  while (!db.dump('payment_attempts').length) await new Promise(resolve => setImmediate(resolve));
  releaseProvider(prepayResult('prepay-race'));
  const [left, right] = await Promise.all([first, second]);
  assert.equal(left.attemptId, right.attemptId);
  assert.equal(providerCalls, 1);
  assert.equal(db.dump('payment_attempts').length, 1);
});

test('definite provider creation failure terminates the attempt and permits a replacement', async () => {
  let providerCalls = 0;
  const { db, service } = paymentServiceFixture(async () => {
    providerCalls += 1;
    if (providerCalls === 1) {
      const error = new Error('provider rejected request');
      error.code = 'PAYMENT_PROVIDER_ERROR';
      throw error;
    }
    return prepayResult('prepay-replacement');
  });
  await assert.rejects(
    service.createPayment({ orderId: 'ord_payment_1', requestId: 'payment_request_failed' }, 'owner-a'),
    error => error.code === 'PAYMENT_PROVIDER_ERROR'
  );
  const replacement = await service.createPayment({
    orderId: 'ord_payment_1', requestId: 'payment_request_replacement'
  }, 'owner-a');
  assert.equal(replacement.state, 'PREPAY_READY');
  assert.equal(providerCalls, 2);
  assert.deepEqual(db.dump('payment_attempts').map(item => item.status).sort(), ['FAILED', 'PREPAY_READY']);
});

test('success convergence is idempotent across query and callback races', async () => {
  const { db, service } = paymentServiceFixture(async () => prepayResult());
  const created = await service.createPayment({
    orderId: 'ord_payment_1', requestId: 'payment_request_converge_race'
  }, 'owner-a');
  const attempt = db.dump('payment_attempts')[0];
  const fact = {
    state: 'SUCCESS', outTradeNo: attempt.outTradeNo, transactionId: 'transaction-race-once',
    appId: attempt.appId, mchId: attempt.mchId, amountCents: attempt.amountCents, currency: attempt.currency
  };
  const results = await Promise.all([
    service.converge(created.attemptId, fact, 'payment-query'),
    service.converge(created.attemptId, fact, 'payment-notify')
  ]);
  assert.deepEqual(results.map(item => item.state), ['CONFIRMED', 'CONFIRMED']);
  assert.equal(db.dump('orders')[0].statusHistory.filter(item => item.to === 'PAID').length, 1);
  assert.equal(db.dump('goods')[0].buyCount, 1);
  assert.equal(db.dump('order_notifications').length, 1);
  assert.equal(db.dump('outbox').length, 1);
});

test('all provider identity mismatches are rejected, recorded and have no business side effects', async () => {
  const mutations = [
    fact => { fact.outTradeNo = 'wrong-out-trade-no'; },
    fact => { fact.appId = 'wrong-app'; },
    fact => { fact.mchId = 'wrong-mch'; },
    fact => { fact.currency = 'USD'; },
    fact => { fact.amountCents = 101; },
    fact => { fact.transactionId = ''; },
    fact => { fact.state = 'UNRECOGNIZED'; },
    fact => { fact.successTime = { forged: true }; }
  ];
  for (let index = 0; index < mutations.length; index += 1) {
    const { db, service } = paymentServiceFixture(async () => prepayResult(`prepay-mismatch-${index}`));
    const created = await service.createPayment({
      orderId: 'ord_payment_1', requestId: `payment_request_mismatch_${index}`
    }, 'owner-a');
    const attempt = db.dump('payment_attempts')[0];
    const fact = {
      state: 'SUCCESS', outTradeNo: attempt.outTradeNo, transactionId: `transaction-${index}`,
      appId: attempt.appId, mchId: attempt.mchId, amountCents: attempt.amountCents, currency: attempt.currency
    };
    mutations[index](fact);
    await assert.rejects(
      service.converge(created.attemptId, fact, 'payment-notify'),
      error => error.code === 'PAYMENT_FACT_MISMATCH'
    );
    assert.equal(db.dump('orders')[0].status, 'PENDING_PAY');
    assert.equal(db.dump('goods')[0].buyCount, 0);
    assert.equal(db.dump('outbox').length, 0);
    assert.equal(db.dump('order_notifications').length, 0);
    assert.equal(db.dump('security_events').length, 1);
  }
});

test('provider failure is terminal and later pending events cannot regress it', async () => {
  const { db, service } = paymentServiceFixture(async () => prepayResult());
  const created = await service.createPayment({
    orderId: 'ord_payment_1', requestId: 'payment_request_terminal_failure'
  }, 'owner-a');
  const attempt = db.dump('payment_attempts')[0];
  const base = {
    outTradeNo: attempt.outTradeNo, transactionId: '', appId: attempt.appId, mchId: attempt.mchId,
    amountCents: attempt.amountCents, currency: attempt.currency
  };
  const failed = await service.converge(created.attemptId, { ...base, state: 'CLOSED' }, 'payment-query');
  const latePending = await service.converge(created.attemptId, { ...base, state: 'NOTPAY' }, 'payment-notify');
  assert.equal(failed.state, 'FAILED');
  assert.equal(latePending.state, 'FAILED');
  assert.equal(db.dump('payment_attempts')[0].providerState, 'CLOSED');
  assert.equal(db.dump('orders')[0].status, 'PENDING_PAY');
});
