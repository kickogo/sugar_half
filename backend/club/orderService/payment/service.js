const { loadPaymentConfig } = require('./config');
const { createTestPaymentAdapter } = require('./test-adapter');
const { createWechatV3Adapter } = require('./wechat-v3-adapter');
const { settle } = require('../club');

const ACTIVE_STATES = ['CREATING', 'PREPAY_READY'];
const PROVIDER_PENDING_STATES = ['NOTPAY', 'USERPAYING'];
const PROVIDER_FAILED_STATES = ['REFUND', 'CLOSED', 'REVOKED', 'PAYERROR'];
const PROVIDER_STATES = ['SUCCESS', ...PROVIDER_PENDING_STATES, ...PROVIDER_FAILED_STATES];

function createPaymentService(options) {
  const {
    db,
    command,
    BusinessError,
    deterministicId,
    eventDocumentId,
    validateId,
    validateRequestId,
    env = process.env,
    secretResolver,
    adapterFactory,
    now = Date.now
  } = options;

  function businessError(code, message) {
    return new BusinessError(code, message);
  }

  async function document(collection, id, source = db) {
    const result = await source.collection(collection).doc(id).get();
    return result.data || null;
  }

  async function adapter(mode, forNewPayment, attempt) {
    let config;
    try {
      config = await loadPaymentConfig({ env, mode, forNewPayment, secretResolver });
    } catch (error) {
      throw businessError(error.code || 'PAYMENT_CONFIG_INVALID', error.message);
    }
    if (attempt && mode === 'test') {
      config = { ...config, amountCents: attempt.amountCents, currency: attempt.currency };
    }
    if (adapterFactory) return adapterFactory(config, { forNewPayment, attempt });
    return mode === 'test' ? createTestPaymentAdapter(config) : createWechatV3Adapter(config);
  }

  function publicAttempt(attempt, state) {
    return {
      attemptId: attempt.attemptId,
      orderId: attempt.orderId,
      state: state || attempt.status,
      providerState: attempt.providerState || null,
      updatedAt: attempt.updatedAt
    };
  }

  function creationReplay(attempt) {
    return {
      ...publicAttempt(attempt),
      ...(attempt.status === 'PREPAY_READY' ? { requestPayment: attempt.requestPayment } : {}),
      idempotentReplay: true
    };
  }

  async function activeAttempt(orderId, source = db) {
    const result = await source.collection('payment_attempts').where({
      orderId,
      status: command.in(ACTIVE_STATES)
    }).orderBy('createdAt', 'desc').limit(1).get();
    return (result.data || [])[0] || null;
  }

  function validateOrderOwner(order, openid) {
    if (!order || order._openid !== openid) throw businessError('FORBIDDEN', 'Order does not exist or is not accessible');
  }

  function validateOrderForPayment(order, openid) {
    validateOrderOwner(order, openid);
    if (order.status !== 'PENDING_PAY') throw businessError('ORDER_NOT_PAYABLE', 'Order is not awaiting payment');
    if (now() >= order.expiresAt) throw businessError('ORDER_EXPIRED', 'Order payment window has expired');
    if (!Number.isSafeInteger(order.totalPriceCents) || order.totalPriceCents < 1) {
      throw businessError('INVALID_ORDER_AMOUNT', 'Order amount is invalid');
    }
  }

  async function createPayment(event, openid) {
    const orderId = validateId(event.orderId, 'orderId');
    const requestId = validateRequestId(event.requestId);
    const attemptId = deterministicId('pat', orderId, requestId);
    const outTradeNo = deterministicId('wx', orderId, requestId);
    const orderBeforeConfig = await document('orders', orderId);
    validateOrderOwner(orderBeforeConfig, openid);
    const replayBeforeConfig = await document('payment_attempts', attemptId);
    if (replayBeforeConfig) {
      if (replayBeforeConfig._openid !== openid) throw businessError('FORBIDDEN', 'Payment attempt is not accessible');
      return creationReplay(replayBeforeConfig);
    }
    if (orderBeforeConfig.paymentAttemptId) {
      const locked = await document('payment_attempts', orderBeforeConfig.paymentAttemptId);
      if (locked && ACTIVE_STATES.includes(locked.status)) {
        if (locked._openid !== openid) throw businessError('FORBIDDEN', 'Payment attempt is not accessible');
        return creationReplay(locked);
      }
    }
    const activeBeforeConfig = await activeAttempt(orderId);
    if (activeBeforeConfig) {
      if (activeBeforeConfig._openid !== openid) throw businessError('FORBIDDEN', 'Payment attempt is not accessible');
      return creationReplay(activeBeforeConfig);
    }
    validateOrderForPayment(orderBeforeConfig, openid);
    const paymentAdapter = await adapter(env.WECHAT_PAY_MODE || 'disabled', true);
    let attempt;
    let closed = false;
    const transaction = await db.startTransaction();
    try {
      const order = await document('orders', orderId, transaction);
      validateOrderOwner(order, openid);
      const replay = await document('payment_attempts', attemptId, transaction);
      if (replay) {
        if (replay._openid !== openid) throw businessError('FORBIDDEN', 'Payment attempt is not accessible');
        await transaction.rollback();
        closed = true;
        return creationReplay(replay);
      }
      if (order.paymentAttemptId) {
        const locked = await document('payment_attempts', order.paymentAttemptId, transaction);
        if (locked && ACTIVE_STATES.includes(locked.status)) {
          if (locked._openid !== openid) throw businessError('FORBIDDEN', 'Payment attempt is not accessible');
          await transaction.rollback();
          closed = true;
          return creationReplay(locked);
        }
      }
      const active = await activeAttempt(orderId, transaction);
      if (active) {
        if (active._openid !== openid) throw businessError('FORBIDDEN', 'Payment attempt is not accessible');
        await transaction.rollback();
        closed = true;
        return creationReplay(active);
      }
      validateOrderForPayment(order, openid);
      const createdAt = now();
      attempt = {
        _openid: openid,
        attemptId,
        requestId,
        orderId,
        outTradeNo,
        adapterMode: paymentAdapter.mode,
        appId: paymentAdapter.appId,
        mchId: paymentAdapter.mchId,
        currency: 'CNY',
        amountCents: order.totalPriceCents,
        status: 'CREATING',
        providerState: null,
        transactionId: null,
        version: 1,
        createdAt,
        updatedAt: createdAt
      };
      await transaction.collection('payment_attempts').doc(attemptId).set({ data: attempt });
      await transaction.collection('orders').doc(orderId).update({ data: {
        paymentAttemptId: attemptId,
        updatedAt: createdAt,
        version: (order.version || 0) + 1
      } });
      await transaction.commit();
      closed = true;
    } catch (error) {
      if (!closed) await transaction.rollback();
      const recovered = await document('payment_attempts', attemptId);
      if (recovered && recovered._openid === openid) return creationReplay(recovered);
      const recoveredActive = await activeAttempt(orderId);
      if (recoveredActive && recoveredActive._openid === openid) return creationReplay(recoveredActive);
      throw error;
    }

    let provider;
    try {
      provider = await paymentAdapter.createJsapiPayment({
        attemptId,
        outTradeNo,
        openid,
        amountCents: attempt.amountCents,
        currency: attempt.currency,
        description: `Order ${orderId}`
      });
    } catch (error) {
      const failedAt = now();
      const definiteFailure = error.code === 'PAYMENT_PROVIDER_ERROR';
      const persisted = await updateCreatingAttempt(attemptId, definiteFailure ? {
        status: 'FAILED', providerState: 'CREATE_FAILED', errorCode: error.code,
        failedAt, updatedAt: failedAt, version: 2
      } : {
        providerState: 'UNKNOWN', errorCode: error.code || 'PAYMENT_CREATE_UNKNOWN',
        updatedAt: failedAt, version: 2
      });
      if (persisted.status === 'CONFIRMED') return publicAttempt(persisted, 'CONFIRMED');
      if (!definiteFailure) return publicAttempt(persisted, 'PENDING');
      throw businessError(error.code, 'Unable to start payment');
    }
    const updatedAt = now();
    const persisted = await updateCreatingAttempt(attemptId, {
      status: 'PREPAY_READY',
      providerState: provider.providerState || 'NOTPAY',
      prepayId: provider.prepayId,
      requestPayment: provider.requestPayment,
      prepayReadyAt: updatedAt,
      updatedAt,
      version: 2
    });
    if (persisted.status === 'CONFIRMED') return publicAttempt(persisted, 'CONFIRMED');
    return { ...publicAttempt(persisted), requestPayment: persisted.requestPayment, idempotentReplay: false };
  }

  async function updateCreatingAttempt(attemptId, update) {
    const transaction = await db.startTransaction();
    let closed = false;
    try {
      const current = await document('payment_attempts', attemptId, transaction);
      if (!current) throw businessError('PAYMENT_NOT_FOUND', 'Payment attempt does not exist');
      if (current.status !== 'CREATING') {
        await transaction.rollback();
        closed = true;
        return current;
      }
      await transaction.collection('payment_attempts').doc(attemptId).update({ data: update });
      await transaction.commit();
      closed = true;
      return { ...current, ...update };
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
  }

  function validateProviderFact(attempt, fact) {
    fact = fact || {};
    const fields = [];
    if (!fact || !PROVIDER_STATES.includes(fact.state)) fields.push('providerState');
    if (fact.outTradeNo !== attempt.outTradeNo) fields.push('outTradeNo');
    if (fact.appId !== attempt.appId) fields.push('appId');
    if (fact.mchId !== attempt.mchId) fields.push('mchId');
    if (fact.currency !== attempt.currency) fields.push('currency');
    if (fact.amountCents !== attempt.amountCents) fields.push('amountCents');
    if (fact.state === 'SUCCESS' && !fact.transactionId) fields.push('transactionId');
    if (fact.successTime != null
      && (typeof fact.successTime !== 'string' || !fact.successTime || fact.successTime.length > 128)) {
      fields.push('successTime');
    }
    return fields;
  }

  async function recordSecurityEvent(attempt, fieldNames, source = db) {
    const createdAt = now();
    const id = deterministicId('sec', attempt.attemptId, String(createdAt), fieldNames.join(','));
    await source.collection('security_events').doc(id).set({ data: {
      actorHash: 'payment-provider',
      eventType: 'PAYMENT_FACT_MISMATCH',
      fieldNames,
      resourceId: attempt.orderId,
      createdAt
    } });
  }

  async function converge(attemptId, fact, source) {
    const safeAttemptId = validateId(attemptId, 'attemptId');
    const transaction = await db.startTransaction();
    let closed = false;
    try {
      const attempt = await document('payment_attempts', safeAttemptId, transaction);
      if (!attempt) throw businessError('PAYMENT_NOT_FOUND', 'Payment attempt does not exist');
      const mismatched = validateProviderFact(attempt, fact || {});
      if (mismatched.length) {
        await recordSecurityEvent(attempt, mismatched, transaction);
        const updatedAt = now();
        await transaction.collection('payment_attempts').doc(safeAttemptId).update({ data: {
          errorCode: 'PAYMENT_FACT_MISMATCH',
          manualReviewAt: updatedAt,
          updatedAt,
          version: (attempt.version || 0) + 1
        } });
        await transaction.commit();
        closed = true;
        throw businessError('PAYMENT_FACT_MISMATCH', 'Payment requires manual review');
      }
      if (fact.state !== 'SUCCESS') {
        const terminal = PROVIDER_FAILED_STATES.includes(fact.state);
        if (attempt.status === 'CONFIRMED') {
          await transaction.rollback();
          closed = true;
          return publicAttempt(attempt, 'CONFIRMED');
        }
        if (attempt.status === 'FAILED') {
          await transaction.rollback();
          closed = true;
          return publicAttempt(attempt, 'FAILED');
        }
        const updatedAt = now();
        const update = {
          providerState: fact.state,
          updatedAt,
          version: (attempt.version || 0) + 1,
          ...(terminal ? { status: 'FAILED', errorCode: fact.state, failedAt: updatedAt } : {})
        };
        await transaction.collection('payment_attempts').doc(safeAttemptId).update({ data: update });
        await transaction.commit();
        closed = true;
        return publicAttempt({ ...attempt, ...update }, terminal ? 'FAILED' : 'PENDING');
      }

      if (attempt.status === 'CONFIRMED') {
        if (attempt.transactionId !== fact.transactionId) {
          await recordSecurityEvent(attempt, ['transactionId'], transaction);
          const reviewAt = now();
          await transaction.collection('payment_attempts').doc(safeAttemptId).update({ data: {
            errorCode: 'PAYMENT_FACT_MISMATCH',
            manualReviewAt: reviewAt,
            updatedAt: reviewAt,
            version: (attempt.version || 0) + 1
          } });
          await transaction.commit();
          closed = true;
          throw businessError('PAYMENT_FACT_MISMATCH', 'Payment requires manual review');
        }
        await transaction.rollback();
        closed = true;
        return publicAttempt(attempt, 'CONFIRMED');
      }

      const order = await document('orders', attempt.orderId, transaction);
      if (!order || order.status !== 'PENDING_PAY' || now() >= order.expiresAt
        || attempt.status === 'FAILED' || order._openid !== attempt._openid
        || order.paymentAttemptId !== safeAttemptId || order.totalPriceCents !== attempt.amountCents) {
        await recordSecurityEvent(attempt, ['orderState'], transaction);
        const reviewAt = now();
        await transaction.collection('payment_attempts').doc(safeAttemptId).update({ data: {
          providerState: fact.state,
          transactionId: fact.transactionId,
          errorCode: 'ORDER_STATE_CONFLICT',
          manualReviewAt: reviewAt,
          updatedAt: reviewAt,
          version: (attempt.version || 0) + 1
        } });
        await transaction.commit();
        closed = true;
        throw businessError('PAYMENT_REQUIRES_REVIEW', 'Payment requires manual review');
      }

      const confirmedAt = now();
      if (order.club) await settle(transaction, order, confirmedAt);
      const transitionEventId = eventDocumentId(order._id, `payment_${safeAttemptId}`);
      const statusHistory = [...(order.statusHistory || []), {
        from: order.status,
        to: 'PAID',
        at: confirmedAt,
        source,
        eventId: transitionEventId
      }];
      await transaction.collection('payment_attempts').doc(safeAttemptId).update({ data: {
        status: 'CONFIRMED',
        providerState: fact.state,
        transactionId: fact.transactionId,
        successTime: fact.successTime || null,
        confirmedAt,
        updatedAt: confirmedAt,
        transitionEventId,
        errorCode: null,
        version: (attempt.version || 0) + 1
      } });
      await transaction.collection('orders').doc(order._id).update({ data: {
        status: 'PAID',
        paymentTransactionId: fact.transactionId,
        paidAt: confirmedAt,
        updatedAt: confirmedAt,
        version: (order.version || 0) + 1,
        statusHistory
      } });
      for (const item of order.items || []) {
        await transaction.collection('goods').doc(item.goodsId).update({ data: {
          buyCount: command.inc(item.quantity),
          updatedAt: confirmedAt
        } });
      }
      await transaction.collection('order_notifications').doc(transitionEventId).set({ data: {
        _openid: order._openid,
        orderId: order._id,
        transitionEventId,
        eventType: 'ORDER_STATUS_CHANGED',
        from: 'PENDING_PAY',
        to: 'PAID',
        adapterMode: attempt.adapterMode,
        deliveryStatus: 'PENDING',
        createdAt: confirmedAt
      } });
      await transaction.collection('outbox').doc(deterministicId('obx', transitionEventId)).set({ data: {
        eventType: 'ORDER_PAID',
        aggregateType: 'order',
        aggregateId: order._id,
        idempotencyKey: transitionEventId,
        status: 'PENDING',
        attempts: 0,
        availableAt: confirmedAt,
        createdAt: confirmedAt,
        updatedAt: confirmedAt
      } });
      await transaction.commit();
      closed = true;
      return publicAttempt({ ...attempt, status: 'CONFIRMED', providerState: fact.state, updatedAt: confirmedAt }, 'CONFIRMED');
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
  }

  async function ownedAttempt(event, openid) {
    let attempt;
    if (event.attemptId) {
      attempt = await document('payment_attempts', validateId(event.attemptId, 'attemptId'));
    } else {
      const orderId = validateId(event.orderId, 'orderId');
      const result = await db.collection('payment_attempts').where({ _openid: openid, orderId })
        .orderBy('createdAt', 'desc').limit(1).get();
      attempt = (result.data || [])[0] || null;
    }
    if (!attempt || attempt._openid !== openid) throw businessError('PAYMENT_NOT_FOUND', 'Payment attempt does not exist');
    return attempt;
  }

  async function queryPayment(event, openid) {
    const attempt = await ownedAttempt(event, openid);
    if (attempt.status === 'CONFIRMED') return publicAttempt(attempt, 'CONFIRMED');
    if (attempt.status === 'FAILED') return publicAttempt(attempt, 'FAILED');
    const paymentAdapter = await adapter(attempt.adapterMode, false, attempt);
    let fact;
    try {
      fact = await paymentAdapter.queryByOutTradeNo(attempt.outTradeNo);
    } catch (_) {
      return publicAttempt(attempt, 'PENDING');
    }
    return converge(attempt.attemptId, fact, 'payment-query');
  }

  async function convergeByOutTradeNo(outTradeNo, fact, source = 'payment-notify') {
    const result = await db.collection('payment_attempts').where({ outTradeNo }).limit(2).get();
    const attempts = result.data || [];
    if (attempts.length !== 1) throw businessError('PAYMENT_NOT_FOUND', 'Payment attempt does not exist');
    return converge(attempts[0].attemptId, fact, source);
  }

  return { createPayment, queryPayment, converge, convergeByOutTradeNo };
}

module.exports = {
  ACTIVE_STATES,
  PROVIDER_FAILED_STATES,
  PROVIDER_PENDING_STATES,
  PROVIDER_STATES,
  createPaymentService
};
