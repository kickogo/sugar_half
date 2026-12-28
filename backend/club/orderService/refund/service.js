'use strict';

const crypto = require('crypto');
const { loadRefundConfig } = require('./config');
const { customerRefund, staffRefund } = require('./public-dto');
const { createTestRefundAdapter } = require('./test-adapter');
const { createWechatRefundAdapter } = require('./wechat-v3-adapter');
const { freeze, resolveRefund } = require('../club');
const { getMember, changePoints } = require('../club-common');

const ELIGIBLE_ORDER_STATUSES = Object.freeze(['PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED']);
const PAUSED_STATUSES = Object.freeze(['REQUESTED', 'PROCESSING', 'FAILED']);
const REFUND_STATUSES = Object.freeze(['REQUESTED', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REJECTED']);
const PROVIDER_TERMINAL_FAILURES = Object.freeze(['ABNORMAL', 'CLOSED']);

function createRefundService(options) {
  const {
    db,
    command,
    BusinessError,
    deterministicId,
    validateId,
    validateRequestId,
    env = process.env,
    secretResolver,
    adapterFactory,
    now = Date.now
  } = options;

  const fail = (code, message) => new BusinessError(code, message);
  const digest = value => crypto.createHash('sha256').update(String(value)).digest('hex');
  const actorHash = value => digest(value).slice(0, 32);

  async function document(collection, id, source = db) {
    const result = await source.collection(collection).where({ _id: id }).limit(2).get();
    const rows = result.data || [];
    return rows.length === 1 ? rows[0] : null;
  }

  function reason(value, field = 'reason', required = false) {
    if (value === undefined || value === null || value === '') {
      if (required) throw fail('INVALID_ARGUMENT', `${field} is required`);
      return null;
    }
    if (typeof value !== 'string' || value !== value.trim()
      || Array.from(value).length > 80 || /[\u0000-\u001f\u007f]/.test(value)) {
      throw fail('INVALID_ARGUMENT', `${field} is invalid`);
    }
    return value;
  }

  function payloadHash(value) {
    const ordered = Object.keys(value).sort().reduce((result, key) => {
      result[key] = value[key];
      return result;
    }, {});
    return digest(JSON.stringify(ordered));
  }

  async function config(forNewRefund, refund) {
    let loaded;
    try {
      loaded = await loadRefundConfig({
        env,
        mode: (refund && refund.adapterMode) || env.WECHAT_REFUND_MODE || 'disabled',
        forNewRefund,
        secretResolver
      });
    } catch (error) {
      throw fail(error.code || 'REFUND_CONFIG_INVALID', error.message || 'Refund configuration is invalid');
    }
    if (refund && loaded.mode === 'test') {
      loaded = {
        ...loaded,
        outTradeNo: refund.outTradeNo,
        transactionId: refund.transactionId,
        amountCents: refund.amountCents,
        totalCents: refund.totalCents,
        currency: refund.currency
      };
    }
    return loaded;
  }

  async function providerAdapter(forNewRefund, refund) {
    const loaded = await config(forNewRefund, refund);
    if (adapterFactory) return { adapter: adapterFactory(loaded, { forNewRefund, refund }), config: loaded };
    return {
      adapter: loaded.mode === 'test' ? createTestRefundAdapter(loaded) : createWechatRefundAdapter(loaded),
      config: loaded
    };
  }

  async function roleFor(openid) {
    const result = await db.collection('roles').where({ _openid: openid }).limit(2).get();
    const rows = result.data || [];
    if (rows.length !== 1 || !['admin', 'super_admin'].includes(rows[0].role)) {
      throw fail('REFUND_FORBIDDEN', 'This refund action requires an admin role');
    }
    return rows[0].role;
  }

  function appendHistory(refund, entry) {
    return [...(Array.isArray(refund.history) ? refund.history : []), entry];
  }

  async function audit(source, refund, action, actor, resultCode, eventKey, at) {
    const id = deterministicId('aud', 'refund', refund._id, action, eventKey);
    await source.collection('audit_events').doc(id).set({ data: {
      actorHash: actorHash(actor),
      action,
      resourceType: 'refund',
      resourceId: refund._id,
      resultCode,
      createdAt: at
    } });
  }

  async function outbox(source, refund, eventType, eventKey, at) {
    const id = deterministicId('obx', eventType, refund._id, eventKey);
    await source.collection('outbox').doc(id).set({ data: {
      eventType,
      aggregateType: 'refund',
      aggregateId: refund._id,
      idempotencyKey: eventKey,
      status: 'PENDING',
      attempts: 0,
      availableAt: at,
      createdAt: at,
      updatedAt: at
    } });
  }

  function validatePayment(order, attempt, loaded) {
    if (!attempt || attempt.status !== 'CONFIRMED' || attempt._openid !== order._openid
      || attempt.orderId !== order._id || attempt.attemptId !== order.paymentAttemptId
      || !attempt.outTradeNo || !attempt.transactionId || !attempt.mchId
      || attempt.mchId !== loaded.mchId
      || attempt.amountCents !== order.totalPriceCents || attempt.currency !== 'CNY') {
      throw fail('REFUND_NOT_ELIGIBLE', 'The original payment is not eligible for refund');
    }
  }

  function requireLinkedOrder(refund, order) {
    if (!order || order._openid !== refund._openid || order.refundId !== refund._id
      || order.refundStatus !== refund.status) {
      throw fail('REFUND_STATE_CONFLICT', 'Order refund state is inconsistent');
    }
    return order;
  }

  function isWithinWindow(order, at, afterSalesDays) {
    return Number.isFinite(order.paidAt)
      && at <= order.paidAt + afterSalesDays * 24 * 60 * 60 * 1000;
  }

  function canRequestOrder(order, at, afterSalesDays) {
    return Boolean(order && ELIGIBLE_ORDER_STATUSES.includes(order.status)
      && (order.refundStatus || 'NONE') === 'NONE'
      && isWithinWindow(order, at, afterSalesDays));
  }

  async function requestRefund(event, openid) {
    const orderId = validateId(event.orderId, 'orderId');
    const requestId = validateRequestId(event.requestId);
    const requestReason = reason(event.reason);
    const requestPayloadHash = payloadHash({ orderId, reason: requestReason });
    const refundId = deterministicId('rfd', orderId);
    const existing = await document('refunds', refundId);
    if (existing) {
      if (existing._openid !== openid) throw fail('REFUND_FORBIDDEN', 'Refund is not accessible');
      if (existing.requestId === requestId && existing.requestPayloadHash === requestPayloadHash) {
        return { refund: customerRefund(existing), idempotentReplay: true };
      }
      throw fail('REFUND_ALREADY_EXISTS', 'A refund already exists for this order');
    }
    const loaded = await config(true);
    const transaction = await db.startTransaction();
    let closed = false;
    try {
      const order = await document('orders', orderId, transaction);
      if (!order || order._openid !== openid) throw fail('REFUND_FORBIDDEN', 'Order is not accessible');
      const replay = await document('refunds', refundId, transaction);
      if (replay) {
        await transaction.rollback();
        closed = true;
        if (replay.requestId === requestId && replay.requestPayloadHash === requestPayloadHash) {
          return { refund: customerRefund(replay), idempotentReplay: true };
        }
        throw fail('REFUND_ALREADY_EXISTS', 'A refund already exists for this order');
      }
      if (!ELIGIBLE_ORDER_STATUSES.includes(order.status) || (order.refundStatus || 'NONE') !== 'NONE') {
        throw fail('REFUND_NOT_ELIGIBLE', 'This order is not eligible for refund');
      }
      const requestedAt = now();
      if (!isWithinWindow(order, requestedAt, loaded.afterSalesDays)) {
        throw fail('REFUND_WINDOW_EXPIRED', 'The after-sales refund window has expired');
      }
      const attempt = order.paymentAttemptId && await document('payment_attempts', order.paymentAttemptId, transaction);
      validatePayment(order, attempt, loaded);
      const history = [{
        from: 'NONE', to: 'REQUESTED', action: 'request', actorHash: actorHash(openid),
        requestId, resultCode: 'ACCEPTED', providerStatus: null,
        evidenceHash: requestPayloadHash, createdAt: requestedAt
      }];
      const refund = {
        _openid: openid,
        orderId,
        paymentAttemptId: attempt.attemptId,
        outTradeNo: attempt.outTradeNo,
        transactionId: attempt.transactionId,
        mchId: attempt.mchId,
        outRefundNo: null,
        providerRefundId: null,
        providerStatus: null,
        adapterMode: loaded.mode,
        amountCents: order.totalPriceCents,
        totalCents: attempt.amountCents,
        currency: attempt.currency,
        status: 'REQUESTED',
        version: 1,
        manualReview: false,
        requestId,
        requestPayloadHash,
        requestReason,
        requestedAt,
        history,
        createdAt: requestedAt,
        updatedAt: requestedAt
      };
      if (order.club) refund.frozenScores = await freeze(transaction, order, requestedAt);
      await transaction.collection('refunds').doc(refundId).set({ data: refund });
      await transaction.collection('orders').doc(orderId).update({ data: {
        refundId,
        refundStatus: 'REQUESTED',
        fulfillmentPaused: true,
        version: (order.version || 0) + 1,
        updatedAt: requestedAt
      } });
      await audit(transaction, { ...refund, _id: refundId }, 'REFUND_REQUEST', openid, 'ACCEPTED', requestId, requestedAt);
      await outbox(transaction, { ...refund, _id: refundId }, 'REFUND_REQUESTED', requestId, requestedAt);
      await transaction.commit();
      closed = true;
      return { refund: customerRefund({ ...refund, _id: refundId }), idempotentReplay: false };
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
  }

  async function detail(event, openid) {
    const orderId = validateId(event.orderId, 'orderId');
    const order = await document('orders', orderId);
    if (!order || order._openid !== openid) throw fail('REFUND_FORBIDDEN', 'Order is not accessible');
    let refund = null;
    if (order.refundId) {
      refund = await document('refunds', order.refundId);
      if (refund && (refund.orderId !== orderId || refund._openid !== openid)) {
        throw fail('REFUND_STATE_CONFLICT', 'Order refund state is inconsistent');
      }
    }
    if (!refund) {
      const rows = await db.collection('refunds').where({ orderId, _openid: openid }).limit(2).get();
      refund = rows.data[0] || null;
    }
    let canRequest = false;
    if (!refund) {
      try {
        const loaded = await config(true);
        canRequest = canRequestOrder(order, now(), loaded.afterSalesDays);
      } catch (_) { canRequest = false; }
    }
    return { refund: customerRefund(refund, canRequest), canRequest };
  }

  function historyReplay(refund, action, requestId, hash) {
    return (refund.history || []).find(item => item.action === action && item.requestId === requestId
      && item.evidenceHash === hash);
  }

  async function review(event, openid) {
    const role = await roleFor(openid);
    const refundId = validateId(event.refundId, 'refundId');
    const requestId = validateRequestId(event.requestId);
    const decision = event.decision;
    if (!['approve', 'reject'].includes(decision)) throw fail('INVALID_ARGUMENT', 'decision is invalid');
    if (!Number.isSafeInteger(event.expectedVersion) || event.expectedVersion < 1) {
      throw fail('INVALID_ARGUMENT', 'expectedVersion is invalid');
    }
    const reviewReason = reason(event.reason, 'reason', decision === 'reject');
    const reviewHash = payloadHash({
      actorHash: actorHash(openid),
      decision,
      reason: reviewReason,
      expectedVersion: event.expectedVersion
    });
    const initial = await document('refunds', refundId);
    if (initial && historyReplay(initial, `review.${decision}`, requestId, reviewHash)) {
      return { refund: staffRefund(initial), idempotentReplay: true };
    }
    // Disabling the feature must stop new submissions to the provider, but an
    // operator still needs to be able to reject an already-open request so the
    // original order can resume fulfillment.
    if (decision === 'approve') await config(true);
    const transaction = await db.startTransaction();
    let closed = false;
    let approved;
    try {
      const refund = await document('refunds', refundId, transaction);
      if (!refund) throw fail('REFUND_STATE_CONFLICT', 'Refund does not exist');
      if (historyReplay(refund, `review.${decision}`, requestId, reviewHash)) {
        await transaction.rollback();
        closed = true;
        return { refund: staffRefund(refund), idempotentReplay: true };
      }
      if (refund.version !== event.expectedVersion || refund.status !== 'REQUESTED') {
        throw fail('REFUND_STATE_CONFLICT', 'Refund state changed; refresh and retry');
      }
      const order = requireLinkedOrder(
        refund,
        await document('orders', refund.orderId, transaction)
      );
      const reviewedAt = now();
      const status = decision === 'approve' ? 'PROCESSING' : 'REJECTED';
      if (order.club && status === 'REJECTED') await resolveRefund(transaction, order, refund, reviewedAt, false);
      const outRefundNo = decision === 'approve'
        ? (refund.outRefundNo || deterministicId('wrf', refund.orderId))
        : refund.outRefundNo;
      const history = appendHistory(refund, {
        from: refund.status, to: status, action: `review.${decision}`,
        actorHash: actorHash(openid), requestId, resultCode: decision === 'approve' ? 'APPROVED' : 'REJECTED',
        providerStatus: refund.providerStatus || null, evidenceHash: reviewHash, createdAt: reviewedAt
      });
      const update = {
        status,
        outRefundNo,
        reviewerActorHash: actorHash(openid),
        reviewerRole: role,
        reviewedAt,
        safeRejectReason: decision === 'reject' ? reviewReason : null,
        rejectReason: decision === 'reject' ? reviewReason : null,
        submittedAt: decision === 'approve' ? reviewedAt : null,
        history,
        version: refund.version + 1,
        updatedAt: reviewedAt
      };
      await transaction.collection('refunds').doc(refundId).update({ data: update });
      await transaction.collection('orders').doc(order._id).update({ data: {
        refundStatus: status,
        fulfillmentPaused: PAUSED_STATUSES.includes(status),
        version: (order.version || 0) + 1,
        updatedAt: reviewedAt
      } });
      await audit(transaction, refund, `REFUND_${decision.toUpperCase()}`, openid, status, requestId, reviewedAt);
      await outbox(transaction, refund, `REFUND_${status}`, requestId, reviewedAt);
      await transaction.commit();
      closed = true;
      approved = { ...refund, ...update };
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
    if (decision === 'reject') return { refund: staffRefund(approved), idempotentReplay: false };
    return submitToProvider(approved, requestId, false);
  }

  function validateProviderFact(refund, fact) {
    const mismatched = [];
    if (!fact || !['SUCCESS', 'PROCESSING', 'ABNORMAL', 'CLOSED'].includes(fact.state)) mismatched.push('providerStatus');
    if (!fact || fact.outRefundNo !== refund.outRefundNo) mismatched.push('outRefundNo');
    if (!fact || fact.outTradeNo !== refund.outTradeNo) mismatched.push('outTradeNo');
    if (!fact || fact.transactionId !== refund.transactionId) mismatched.push('transactionId');
    if (!fact || fact.mchId !== refund.mchId) mismatched.push('mchId');
    if (!fact || fact.amountCents !== refund.amountCents) mismatched.push('amountCents');
    if (!fact || fact.totalCents !== refund.totalCents) mismatched.push('totalCents');
    if (!fact || fact.currency !== refund.currency) mismatched.push('currency');
    if (fact && fact.successTime != null
      && (typeof fact.successTime !== 'string' || !fact.successTime || fact.successTime.length > 128)) mismatched.push('successTime');
    return mismatched;
  }

  function providerEvidenceHash(fact) {
    return payloadHash(fact || {});
  }

  function hasProviderEvidenceInCurrentState(refund, evidenceHash) {
    const history = Array.isArray(refund.history) ? refund.history : [];
    let boundary = 0;
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const item = history[index];
      if (item && item.from !== item.to) {
        boundary = index;
        break;
      }
    }
    return history.slice(boundary).some(item => item && item.evidenceHash === evidenceHash
      && ['refund-query', 'refund-notify', 'provider.mismatch'].includes(item.action));
  }

  async function markSubmission(refundId, provider, requestId) {
    const transaction = await db.startTransaction();
    let closed = false;
    try {
      const refund = await document('refunds', refundId, transaction);
      if (!refund || refund.status !== 'PROCESSING') {
        await transaction.rollback();
        closed = true;
        return refund;
      }
      const at = now();
      const update = {
        providerStatus: provider.providerStatus || 'PROCESSING',
        providerRefundId: provider.providerRefundId || refund.providerRefundId || null,
        history: appendHistory(refund, {
          from: refund.status, to: refund.status, action: 'provider.submit', actorHash: 'provider',
          requestId, resultCode: 'ACCEPTED', providerStatus: provider.providerStatus || 'PROCESSING',
          evidenceHash: digest(JSON.stringify({ providerStatus: provider.providerStatus, providerRefundId: provider.providerRefundId })),
          createdAt: at
        }),
        updatedAt: at,
        version: refund.version + 1
      };
      await transaction.collection('refunds').doc(refundId).update({ data: update });
      await audit(transaction, refund, 'REFUND_PROVIDER_SUBMIT', 'provider', 'ACCEPTED', requestId, at);
      await transaction.commit();
      closed = true;
      return { ...refund, ...update };
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
  }

  async function markProviderFailure(refundId, requestId, errorCode) {
    const transaction = await db.startTransaction();
    let closed = false;
    try {
      const refund = await document('refunds', refundId, transaction);
      if (!refund || refund.status !== 'PROCESSING') {
        await transaction.rollback();
        closed = true;
        return refund;
      }
      const order = requireLinkedOrder(
        refund,
        await document('orders', refund.orderId, transaction)
      );
      const at = now();
      const update = {
        status: 'FAILED', providerStatus: 'CREATE_FAILED', errorCategory: 'PROVIDER_REJECTED', failedAt: at,
        history: appendHistory(refund, {
          from: 'PROCESSING', to: 'FAILED', action: 'provider.submit', actorHash: 'provider', requestId,
          resultCode: errorCode || 'REFUND_PROVIDER_ERROR', providerStatus: 'CREATE_FAILED',
          evidenceHash: digest(errorCode || 'REFUND_PROVIDER_ERROR'), createdAt: at
        }),
        updatedAt: at, version: refund.version + 1
      };
      await transaction.collection('refunds').doc(refundId).update({ data: update });
      await transaction.collection('orders').doc(order._id).update({ data: {
        refundStatus: 'FAILED', fulfillmentPaused: true, version: (order.version || 0) + 1, updatedAt: at
      } });
      await audit(transaction, refund, 'REFUND_PROVIDER_SUBMIT', 'provider', 'FAILED', requestId, at);
      await transaction.commit();
      closed = true;
      return { ...refund, ...update };
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
  }

  async function markProviderFactMismatch(refundId, requestId, fact, fields) {
    const transaction = await db.startTransaction();
    let closed = false;
    try {
      const refund = await document('refunds', refundId, transaction);
      if (!refund) throw fail('REFUND_STATE_CONFLICT', 'Refund does not exist');
      const at = now();
      await recordMismatch(transaction, refund, fields, fact, at);
      await transaction.collection('refunds').doc(refundId).update({ data: {
        manualReview: true,
        errorCategory: 'FACT_MISMATCH',
        history: appendHistory(refund, {
          from: refund.status, to: refund.status, action: 'provider.submit', actorHash: 'provider',
          requestId, resultCode: 'REFUND_FACT_MISMATCH', providerStatus: fact && fact.state || null,
          evidenceHash: digest(JSON.stringify(fact || {})), createdAt: at
        }),
        updatedAt: at,
        version: refund.version + 1
      } });
      await audit(transaction, refund, 'REFUND_FACT_VERIFY', 'refund-create', 'REFUND_FACT_MISMATCH', requestId, at);
      await transaction.commit();
      closed = true;
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
    throw fail('REFUND_FACT_MISMATCH', 'Refund facts require manual review');
  }

  async function submitToProvider(refund, requestId, replay) {
    const boundary = await providerAdapter(false, refund);
    let provider;
    try {
      provider = await boundary.adapter.createWholeRefund({
        outTradeNo: refund.outTradeNo,
        transactionId: refund.transactionId,
        outRefundNo: refund.outRefundNo,
        amountCents: refund.amountCents,
        totalCents: refund.totalCents,
        currency: refund.currency,
        reason: refund.requestReason || 'Customer refund',
        notifyUrl: boundary.config.notifyUrl
      });
    } catch (error) {
      if (error && error.code === 'REFUND_PROVIDER_ERROR') {
        const failed = await markProviderFailure(refund._id, requestId, error.code);
        return { refund: staffRefund(failed), idempotentReplay: replay };
      }
      return { refund: staffRefund(await document('refunds', refund._id)), idempotentReplay: replay, providerPending: true };
    }
    if (provider && provider.fact) {
      const mismatched = validateProviderFact(refund, provider.fact);
      if (mismatched.length) {
        return markProviderFactMismatch(refund._id, requestId, provider.fact, mismatched);
      }
    }
    const persisted = await markSubmission(refund._id, provider, requestId);
    return { refund: staffRefund(persisted), idempotentReplay: replay };
  }

  async function recordMismatch(source, refund, fields, fact, at) {
    const evidenceHash = digest(JSON.stringify(fact || {}));
    const id = deterministicId('sec', refund._id, digest(fields.slice().sort().join(',')), evidenceHash);
    await source.collection('security_events').doc(id).set({ data: {
      actorHash: 'refund-provider', eventType: 'REFUND_FACT_MISMATCH', fieldNames: fields,
      resourceId: refund._id, evidenceHash, createdAt: at
    } });
  }

  async function correctPoints(source, refund, at) {
    const correctionId = deterministicId('sld', 'refund', refund.orderId);
    if (await document('score_ledgers', correctionId, source)) return 'ALREADY_CORRECTED';
    const awards = await source.collection('score_ledgers').where({ sourceType: 'order_award', sourceId: refund.orderId }).limit(2).get();
    const awardRows = awards.data || [];
    const award = awardRows.length === 1 ? awardRows[0] : null;
    if (!award || award._openid !== refund._openid
      || !Number.isSafeInteger(award.delta) || award.delta <= 0) return 'NO_ORIGINAL_AWARD';
    const users = await source.collection('users').where({ _openid: refund._openid }).limit(2).get();
    const userRows = users.data || [];
    const user = userRows.length === 1 ? userRows[0] : null;
    if (!user) return 'USER_NOT_FOUND';
    let balanceAfter, debtAfter;
    if (user.scoreLots != null || user.scoreDebt != null) {
      // 老订单也可能由已迁入新积分批次的会员发起退款，不能只改汇总余额。
      const member = await getMember(source, refund._openid, at, true);
      await changePoints(source, member, {
        type: 'refund', delta: -award.delta, title: '退款扣回赠分', now: at, orderId: refund.orderId
      });
      balanceAfter = member.scores;
      debtAfter = member.scoreDebt;
    } else {
      const current = Math.max(0, Number.isSafeInteger(user.scores) ? user.scores : 0);
      const debt = Math.max(0, Number.isSafeInteger(user.pointsDebt) ? user.pointsDebt : 0);
      const deducted = Math.min(current, award.delta);
      balanceAfter = current - deducted;
      debtAfter = debt + award.delta - deducted;
      await source.collection('users').doc(user._id).update({ data: { scores: balanceAfter, pointsDebt: debtAfter, updatedAt: at } });
    }
    await source.collection('score_ledgers').doc(correctionId).set({ data: {
      _openid: refund._openid, sourceType: 'refund_correction', sourceId: refund.orderId,
      delta: -award.delta, balanceAfter, debtAfter, createdAt: at
    } });
    return 'CORRECTED';
  }

  async function converge(refundId, fact, sourceName = 'refund-query') {
    const safeRefundId = validateId(refundId, 'refundId');
    const transaction = await db.startTransaction();
    let closed = false;
    try {
      const refund = await document('refunds', safeRefundId, transaction);
      if (!refund) throw fail('REFUND_STATE_CONFLICT', 'Refund does not exist');
      const evidenceHash = providerEvidenceHash(fact);
      const mismatched = validateProviderFact(refund, fact);
      if (mismatched.length) {
        if (hasProviderEvidenceInCurrentState(refund, evidenceHash)) {
          await transaction.rollback();
          closed = true;
          throw fail('REFUND_FACT_MISMATCH', 'Refund facts require manual review');
        }
        const at = now();
        await recordMismatch(transaction, refund, mismatched, fact, at);
        await transaction.collection('refunds').doc(safeRefundId).update({ data: {
          manualReview: true,
          errorCategory: 'FACT_MISMATCH',
          history: appendHistory(refund, {
            from: refund.status, to: refund.status, action: 'provider.mismatch', actorHash: 'provider',
            requestId: null, resultCode: 'REFUND_FACT_MISMATCH', providerStatus: fact && fact.state || null,
            evidenceHash, createdAt: at
          }),
          updatedAt: at,
          version: refund.version + 1
        } });
        await audit(transaction, refund, 'REFUND_FACT_VERIFY', sourceName, 'REFUND_FACT_MISMATCH', `mismatch_${evidenceHash}`, at);
        await transaction.commit();
        closed = true;
        throw fail('REFUND_FACT_MISMATCH', 'Refund facts require manual review');
      }
      if (refund.status === 'SUCCEEDED') {
        await transaction.rollback();
        closed = true;
        return staffRefund(refund);
      }
      if (hasProviderEvidenceInCurrentState(refund, evidenceHash)) {
        await transaction.rollback();
        closed = true;
        return staffRefund(refund);
      }
      const at = now();
      if (fact.state === 'SUCCESS') {
        if (!['PROCESSING', 'FAILED'].includes(refund.status)) {
          await transaction.rollback();
          closed = true;
          return staffRefund(refund);
        }
        const order = requireLinkedOrder(
          refund,
          await document('orders', refund.orderId, transaction)
        );
        const pointsResult = order.club
          ? await resolveRefund(transaction, order, refund, at, true)
          : await correctPoints(transaction, refund, at);
        const update = {
          status: 'SUCCEEDED', providerStatus: 'SUCCESS', providerRefundId: fact.providerRefundId,
          succeededAt: at, successTime: fact.successTime || null, lastQueriedAt: sourceName === 'refund-query' ? at : refund.lastQueriedAt || null,
          errorCategory: null,
          history: appendHistory(refund, {
            from: refund.status, to: 'SUCCEEDED', action: sourceName, actorHash: 'provider', requestId: null,
            resultCode: pointsResult, providerStatus: 'SUCCESS', evidenceHash, createdAt: at
          }),
          updatedAt: at, version: refund.version + 1
        };
        await transaction.collection('refunds').doc(safeRefundId).update({ data: update });
        await transaction.collection('orders').doc(order._id).update({ data: {
          refundStatus: 'SUCCEEDED', fulfillmentPaused: true, version: (order.version || 0) + 1, updatedAt: at
        } });
        await audit(transaction, refund, 'REFUND_SUCCEEDED', sourceName, pointsResult, `success_${refund.outRefundNo}`, at);
        await outbox(transaction, refund, 'REFUND_SUCCEEDED', refund.outRefundNo, at);
        await transaction.commit();
        closed = true;
        return staffRefund({ ...refund, ...update });
      }
      if (PROVIDER_TERMINAL_FAILURES.includes(fact.state) && refund.status === 'PROCESSING') {
        const order = requireLinkedOrder(
          refund,
          await document('orders', refund.orderId, transaction)
        );
        const update = {
          status: 'FAILED', providerStatus: fact.state, providerRefundId: fact.providerRefundId,
          errorCategory: 'PROVIDER_TERMINAL', failedAt: at,
          history: appendHistory(refund, {
            from: 'PROCESSING', to: 'FAILED', action: sourceName, actorHash: 'provider', requestId: null,
            resultCode: fact.state, providerStatus: fact.state, evidenceHash, createdAt: at
          }),
          lastQueriedAt: sourceName === 'refund-query' ? at : refund.lastQueriedAt || null,
          updatedAt: at, version: refund.version + 1
        };
        await transaction.collection('refunds').doc(safeRefundId).update({ data: update });
        await transaction.collection('orders').doc(order._id).update({ data: {
          refundStatus: 'FAILED', fulfillmentPaused: true, version: (order.version || 0) + 1, updatedAt: at
        } });
        await audit(transaction, refund, 'REFUND_PROVIDER_RESULT', sourceName, fact.state, `failure_${evidenceHash}`, at);
        await transaction.commit();
        closed = true;
        return staffRefund({ ...refund, ...update });
      }
      const update = {
        providerStatus: fact.state,
        providerRefundId: fact.providerRefundId || refund.providerRefundId || null,
        lastQueriedAt: sourceName === 'refund-query' ? at : refund.lastQueriedAt || null,
        history: appendHistory(refund, {
          from: refund.status, to: refund.status, action: sourceName, actorHash: 'provider', requestId: null,
          resultCode: fact.state, providerStatus: fact.state, evidenceHash, createdAt: at
        }),
        updatedAt: at,
        version: refund.version + 1
      };
      await transaction.collection('refunds').doc(safeRefundId).update({ data: update });
      await audit(transaction, refund, 'REFUND_PROVIDER_RESULT', sourceName, fact.state, `result_${evidenceHash}`, at);
      await transaction.commit();
      closed = true;
      return staffRefund({ ...refund, ...update });
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
  }

  async function convergeByOutRefundNo(outRefundNo, fact, sourceName = 'refund-notify') {
    const value = validateId(outRefundNo, 'outRefundNo');
    const result = await db.collection('refunds').where({ outRefundNo: value }).limit(2).get();
    if ((result.data || []).length !== 1) throw fail('REFUND_STATE_CONFLICT', 'Refund does not exist');
    return converge(result.data[0]._id, fact, sourceName);
  }

  async function query(event, openid) {
    await roleFor(openid);
    const refundId = validateId(event.refundId, 'refundId');
    const refund = await document('refunds', refundId);
    if (!refund) throw fail('REFUND_STATE_CONFLICT', 'Refund does not exist');
    if (!refund.outRefundNo || !['PROCESSING', 'FAILED', 'SUCCEEDED'].includes(refund.status)) {
      throw fail('REFUND_STATE_CONFLICT', 'Refund is not queryable');
    }
    if (refund.status === 'SUCCEEDED') return { refund: staffRefund(refund) };
    const boundary = await providerAdapter(false, refund);
    let fact;
    try { fact = await boundary.adapter.queryByOutRefundNo(refund.outRefundNo); }
    catch (_) { return { refund: staffRefund(refund), providerPending: true }; }
    return { refund: await converge(refundId, fact, 'refund-query') };
  }

  async function retry(event, openid) {
    await roleFor(openid);
    const refundId = validateId(event.refundId, 'refundId');
    const requestId = validateRequestId(event.requestId);
    if (!Number.isSafeInteger(event.expectedVersion) || event.expectedVersion < 1) {
      throw fail('INVALID_ARGUMENT', 'expectedVersion is invalid');
    }
    const retryHash = payloadHash({ actorHash: actorHash(openid), expectedVersion: event.expectedVersion });
    const initial = await document('refunds', refundId);
    if (!initial || initial.status !== 'FAILED' || initial.version !== event.expectedVersion) {
      if (initial && historyReplay(initial, 'retry', requestId, retryHash)) {
        return { refund: staffRefund(initial), idempotentReplay: true };
      }
      throw fail('REFUND_STATE_CONFLICT', 'Refund state changed; refresh and retry');
    }
    const boundary = await providerAdapter(false, initial);
    let retryExpectedVersion;
    try {
      const fact = await boundary.adapter.queryByOutRefundNo(initial.outRefundNo);
      const afterQuery = await converge(refundId, fact, 'refund-query');
      if (!PROVIDER_TERMINAL_FAILURES.includes(fact.state)) {
        return { refund: afterQuery, providerPending: fact.state === 'PROCESSING' };
      }
      retryExpectedVersion = afterQuery.version;
    } catch (error) {
      if (error instanceof BusinessError) throw error;
      // An unknown query result cannot prove that resubmitting the same refund is safe.
      return { refund: staffRefund(initial), providerPending: true };
    }
    const transaction = await db.startTransaction();
    let closed = false;
    let processing;
    try {
      const refund = await document('refunds', refundId, transaction);
      if (historyReplay(refund || {}, 'retry', requestId, retryHash)) {
        await transaction.rollback();
        closed = true;
        return { refund: staffRefund(refund), idempotentReplay: true };
      }
      if (!refund || refund.status !== 'FAILED' || refund.version !== retryExpectedVersion) {
        throw fail('REFUND_STATE_CONFLICT', 'Refund state changed; refresh and retry');
      }
      const order = requireLinkedOrder(
        refund,
        await document('orders', refund.orderId, transaction)
      );
      const at = now();
      const update = {
        status: 'PROCESSING', providerStatus: 'PROCESSING', errorCategory: null, submittedAt: at,
        history: appendHistory(refund, {
          from: 'FAILED', to: 'PROCESSING', action: 'retry', actorHash: actorHash(openid), requestId,
          resultCode: 'RETRYING', providerStatus: refund.providerStatus, evidenceHash: retryHash, createdAt: at
        }),
        updatedAt: at, version: refund.version + 1
      };
      await transaction.collection('refunds').doc(refundId).update({ data: update });
      await transaction.collection('orders').doc(order._id).update({ data: {
        refundStatus: 'PROCESSING', fulfillmentPaused: true, version: (order.version || 0) + 1, updatedAt: at
      } });
      await audit(transaction, refund, 'REFUND_RETRY', openid, 'PROCESSING', requestId, at);
      await transaction.commit();
      closed = true;
      processing = { ...refund, ...update };
    } catch (error) {
      if (!closed) await transaction.rollback();
      throw error;
    }
    return submitToProvider(processing, requestId, false);
  }

  function encodeCursor(refund) {
    return Buffer.from(JSON.stringify([refund.updatedAt, refund._id]), 'utf8').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function decodeCursor(value) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || value.length > 256 || !/^[A-Za-z0-9_-]+$/.test(value)) {
      throw fail('INVALID_ARGUMENT', 'cursor is invalid');
    }
    try {
      const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
      const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
      if (!Array.isArray(parsed) || parsed.length !== 2 || !Number.isFinite(parsed[0])
        || typeof parsed[1] !== 'string' || !parsed[1]) throw new Error('shape');
      return { updatedAt: parsed[0], _id: parsed[1] };
    } catch (_) { throw fail('INVALID_ARGUMENT', 'cursor is invalid'); }
  }

  async function staffList(event, openid) {
    await roleFor(openid);
    const limit = event.limit === undefined ? 20 : event.limit;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw fail('INVALID_ARGUMENT', 'limit is invalid');
    if (event.status && !REFUND_STATUSES.includes(event.status)) throw fail('INVALID_ARGUMENT', 'status is invalid');
    const cursor = decodeCursor(event.cursor);
    const filters = [];
    if (event.status) filters.push({ status: event.status });
    if (cursor) filters.push(command.or([
      { updatedAt: command.lt(cursor.updatedAt) },
      command.and([{ updatedAt: cursor.updatedAt }, { _id: command.lt(cursor._id) }])
    ]));
    const criteria = filters.length > 1 ? command.and(filters) : filters[0];
    const refunds = db.collection('refunds');
    const result = await (criteria ? refunds.where(criteria) : refunds)
      .orderBy('updatedAt', 'desc').orderBy('_id', 'desc').limit(limit + 1).get();
    const page = (result.data || []).slice(0, limit);
    const hasMore = (result.data || []).length > limit;
    return { refunds: page.map(staffRefund), hasMore, nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1]) : null };
  }

  return {
    requestRefund,
    detail,
    review,
    retry,
    query,
    staffList,
    converge,
    convergeByOutRefundNo,
    validateProviderFact
  };
}

module.exports = {
  ELIGIBLE_ORDER_STATUSES,
  PAUSED_STATUSES,
  REFUND_STATUSES,
  createRefundService
};
