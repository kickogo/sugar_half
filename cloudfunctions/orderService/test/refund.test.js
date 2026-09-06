'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BusinessError, deterministicId, validateId, validateRequestId } = require('../core');
const { createRefundService } = require('../refund/service');
const { createFakeCloud } = require('../../../test/support/fakeCloud');

const DAY_MS = 24 * 60 * 60 * 1000;

function expectCode(promise, code) {
  return assert.rejects(promise, error => error instanceof BusinessError && error.code === code);
}

function fixture(overrides = {}) {
  let clock = overrides.now || Date.UTC(2026, 7, 30, 10);
  let queryState = overrides.queryState || 'PROCESSING';
  let queryOverride = null;
  let createOverride = null;
  let createCalls = 0;
  let queryCalls = 0;
  const order = {
    _id: 'ord_refund_1', _openid: 'owner-a', status: overrides.orderStatus || 'PAID',
    refundStatus: 'NONE', refundId: null, fulfillmentPaused: false,
    paidAt: overrides.paidAt === undefined ? clock - DAY_MS : overrides.paidAt,
    totalPriceCents: 1200, paymentAttemptId: 'pat_refund_1', version: 3, updatedAt: clock - DAY_MS
  };
  const payment = {
    _id: 'pat_refund_1', attemptId: 'pat_refund_1', orderId: order._id, _openid: order._openid,
    status: 'CONFIRMED', outTradeNo: 'trade_refund_1', transactionId: 'transaction_refund_1',
    mchId: 'test-mch-id', amountCents: 1200, currency: 'CNY'
  };
  const cloud = createFakeCloud({
    orders: [order], payment_attempts: [payment], refunds: [],
    roles: overrides.roles || [
      { _id: 'role-admin-for-staff-path', _openid: 'staff-a', role: 'admin' },
      { _id: 'role-admin', _openid: 'admin-a', role: 'admin' }
    ],
    users: overrides.users || [], score_ledgers: overrides.scoreLedgers || [],
    audit_events: [], outbox: [], security_events: []
  });
  const env = {
    FEATURE_REFUND_ENABLED: 'true', WECHAT_REFUND_MODE: 'test', REFUND_AFTER_SALES_DAYS: '7'
  };
  const adapterFactory = loaded => ({
    async createWholeRefund(input) {
      createCalls += 1;
      if (createOverride) return createOverride(input, loaded);
      return { providerStatus: 'PROCESSING', providerRefundId: `provider_${input.outRefundNo}` };
    },
    async queryByOutRefundNo(outRefundNo) {
      queryCalls += 1;
      if (queryOverride) return queryOverride(outRefundNo, loaded);
      return {
        state: queryState, outRefundNo, outTradeNo: loaded.outTradeNo,
        transactionId: loaded.transactionId, mchId: loaded.mchId,
        amountCents: loaded.amountCents, totalCents: loaded.totalCents,
        currency: loaded.currency, providerRefundId: `provider_${outRefundNo}`,
        successTime: queryState === 'SUCCESS' ? new Date(clock).toISOString() : null
      };
    }
  });
  const service = createRefundService({
    db: cloud._database, command: cloud._database.command, BusinessError,
    deterministicId, validateId, validateRequestId, env, adapterFactory, now: () => clock
  });
  return {
    db: cloud._database, env, service,
    setNow(value) { clock = value; },
    setQueryState(value) { queryState = value; },
    setQueryOverride(value) { queryOverride = value; },
    setCreateOverride(value) { createOverride = value; },
    counts() { return { createCalls, queryCalls }; }
  };
}

async function request(service, overrides = {}) {
  return service.requestRefund({
    orderId: 'ord_refund_1', requestId: 'refund_request_1234', reason: '口味不合适', ...overrides
  }, 'owner-a');
}

async function approve(service, expectedVersion = 1, overrides = {}) {
  const refund = service && service._refund;
  void refund;
  return service.review({
    refundId: deterministicId('rfd', 'ord_refund_1'), requestId: 'refund_review_1234',
    expectedVersion, decision: 'approve', ...overrides
  }, 'staff-a');
}

test('owner request is whole-order, idempotent and keeps fulfillment state orthogonal', async () => {
  const ctx = fixture();
  const first = await request(ctx.service);
  const replay = await request(ctx.service);
  assert.equal(first.refund.status, 'REQUESTED');
  assert.equal(first.refund.amountCents, 1200);
  assert.equal(first.refund.outRefundNo, undefined);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(ctx.db.dump('refunds').length, 1);
  assert.equal(ctx.db.dump('audit_events').length, 1);
  assert.equal(ctx.db.dump('outbox').length, 1);
  const order = ctx.db.dump('orders')[0];
  assert.equal(order.status, 'PAID');
  assert.equal(order.refundStatus, 'REQUESTED');
  assert.equal(order.fulfillmentPaused, true);
  await expectCode(request(ctx.service, { requestId: 'refund_request_5678' }), 'REFUND_ALREADY_EXISTS');
});

test('request enforces ownership, payment fact, eligible state and inclusive after-sales window', async () => {
  const unauthorized = fixture();
  await expectCode(request(unauthorized.service).then(() => unauthorized.service.detail({ orderId: 'ord_refund_1' }, 'other')), 'REFUND_FORBIDDEN');

  const badState = fixture({ orderStatus: 'PENDING_PAY' });
  await expectCode(request(badState.service), 'REFUND_NOT_ELIGIBLE');

  const edge = fixture({ paidAt: Date.UTC(2026, 7, 23, 10) });
  assert.equal((await request(edge.service)).refund.status, 'REQUESTED');

  const expired = fixture({ paidAt: Date.UTC(2026, 7, 23, 10) - 1 });
  await expectCode(request(expired.service), 'REFUND_WINDOW_EXPIRED');

  const invalidPayment = fixture();
  await invalidPayment.db.collection('payment_attempts').doc('pat_refund_1').update({ data: { amountCents: 1199 } });
  await expectCode(request(invalidPayment.service), 'REFUND_NOT_ELIGIBLE');

  const wrongMerchant = fixture();
  await wrongMerchant.db.collection('payment_attempts').doc('pat_refund_1').update({ data: { mchId: 'another-merchant' } });
  await expectCode(request(wrongMerchant.service), 'REFUND_NOT_ELIGIBLE');
});

test('staff approval uses CAS, stable provider number and replays while the feature flag is off', async () => {
  const ctx = fixture();
  await request(ctx.service);
  const approved = await approve(ctx.service);
  assert.equal(approved.refund.status, 'PROCESSING');
  assert.equal(ctx.counts().createCalls, 1);
  const stored = ctx.db.dump('refunds')[0];
  assert.ok(stored.outRefundNo.startsWith('wrf_'));
  assert.equal(ctx.db.dump('orders')[0].fulfillmentPaused, true);
  assert.deepEqual(ctx.db.dump('audit_events').map(item => item.action).sort(), [
    'REFUND_APPROVE', 'REFUND_PROVIDER_SUBMIT', 'REFUND_REQUEST'
  ]);
  await expectCode(ctx.service.review({
    refundId: stored._id, requestId: 'refund_review_1234', expectedVersion: 1, decision: 'approve'
  }, 'admin-a'), 'REFUND_STATE_CONFLICT');
  ctx.env.FEATURE_REFUND_ENABLED = 'false';
  const replay = await approve(ctx.service);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.refund.status, 'PROCESSING');
  assert.equal(ctx.counts().createCalls, 1);
  await expectCode(approve(ctx.service, 1, { requestId: 'refund_review_5678' }), 'REFUND_DISABLED');
});

test('rejection resumes fulfillment and requires a bounded reason', async () => {
  const ctx = fixture();
  await request(ctx.service);
  await expectCode(ctx.service.review({
    refundId: deterministicId('rfd', 'ord_refund_1'), requestId: 'refund_reject_1234',
    expectedVersion: 1, decision: 'reject'
  }, 'staff-a'), 'INVALID_ARGUMENT');
  ctx.env.FEATURE_REFUND_ENABLED = 'false';
  const rejected = await ctx.service.review({
    refundId: deterministicId('rfd', 'ord_refund_1'), requestId: 'refund_reject_1234',
    expectedVersion: 1, decision: 'reject', reason: '已与顾客协商继续履约'
  }, 'staff-a');
  assert.equal(rejected.refund.status, 'REJECTED');
  assert.equal(rejected.refund.safeRejectReason, '已与顾客协商继续履约');
  assert.equal(ctx.db.dump('orders')[0].fulfillmentPaused, false);
});

test('verified query success converges once and corrects awarded points exactly once', async () => {
  const ctx = fixture({
    users: [{ _id: 'user-1', _openid: 'owner-a', scores: 15, pointsDebt: 0 }],
    scoreLedgers: [{ _id: 'award-1', _openid: 'owner-a', sourceType: 'order_award', sourceId: 'ord_refund_1', delta: 20 }]
  });
  await request(ctx.service);
  await approve(ctx.service);
  ctx.setQueryState('SUCCESS');
  const refundId = ctx.db.dump('refunds')[0]._id;
  const succeeded = await ctx.service.query({ refundId }, 'staff-a');
  assert.equal(succeeded.refund.status, 'SUCCEEDED');
  assert.equal(ctx.db.dump('orders')[0].refundStatus, 'SUCCEEDED');
  assert.equal(ctx.db.dump('users')[0].scores, 0);
  assert.equal(ctx.db.dump('users')[0].pointsDebt, 5);
  assert.equal(ctx.db.dump('score_ledgers').filter(row => row.sourceType === 'refund_correction').length, 1);
  const auditCount = ctx.db.dump('audit_events').length;
  const replay = await ctx.service.query({ refundId }, 'admin-a');
  assert.equal(replay.refund.status, 'SUCCEEDED');
  assert.equal(ctx.db.dump('score_ledgers').filter(row => row.sourceType === 'refund_correction').length, 1);
  assert.equal(ctx.db.dump('audit_events').length, auditCount);
});

test('provider convergence fails closed when the order and refund aggregate are no longer linked', async () => {
  const ctx = fixture({
    users: [{ _id: 'user-1', _openid: 'owner-a', scores: 15, pointsDebt: 0 }],
    scoreLedgers: [{ _id: 'award-1', _openid: 'owner-a', sourceType: 'order_award', sourceId: 'ord_refund_1', delta: 20 }]
  });
  await request(ctx.service);
  await approve(ctx.service);
  const refund = ctx.db.dump('refunds')[0];
  const auditCount = ctx.db.dump('audit_events').length;
  await ctx.db.collection('orders').doc(refund.orderId).update({ data: { refundId: 'another-refund' } });
  ctx.setQueryState('SUCCESS');

  await expectCode(ctx.service.query({ refundId: refund._id }, 'staff-a'), 'REFUND_STATE_CONFLICT');

  assert.equal(ctx.db.dump('refunds')[0].status, 'PROCESSING');
  assert.equal(ctx.db.dump('users')[0].scores, 15);
  assert.equal(ctx.db.dump('score_ledgers').filter(row => row.sourceType === 'refund_correction').length, 0);
  assert.equal(ctx.db.dump('audit_events').length, auditCount);
});

test('point correction requires one original award owned by the refund customer', async () => {
  const ctx = fixture({
    users: [{ _id: 'user-1', _openid: 'owner-a', scores: 50, pointsDebt: 0 }],
    scoreLedgers: [{ _id: 'award-1', _openid: 'another-owner', sourceType: 'order_award', sourceId: 'ord_refund_1', delta: 20 }]
  });
  await request(ctx.service);
  await approve(ctx.service);
  ctx.setQueryState('SUCCESS');
  const refundId = ctx.db.dump('refunds')[0]._id;
  await ctx.service.query({ refundId }, 'staff-a');
  assert.equal(ctx.db.dump('users')[0].scores, 50);
  assert.equal(ctx.db.dump('score_ledgers').filter(row => row.sourceType === 'refund_correction').length, 0);
  assert.equal(ctx.db.dump('refunds')[0].history.at(-1).resultCode, 'NO_ORIGINAL_AWARD');
});

test('repeated processing facts do not advance version or duplicate audit evidence', async () => {
  const ctx = fixture();
  await request(ctx.service);
  await approve(ctx.service);
  const refundId = ctx.db.dump('refunds')[0]._id;
  await ctx.service.query({ refundId }, 'staff-a');
  const first = ctx.db.dump('refunds')[0];
  const auditCount = ctx.db.dump('audit_events').length;
  await ctx.service.query({ refundId }, 'admin-a');
  const replay = ctx.db.dump('refunds')[0];
  assert.equal(replay.version, first.version);
  assert.equal(replay.history.length, first.history.length);
  assert.equal(ctx.db.dump('audit_events').length, auditCount);
});

test('terminal provider failure retries with the same refund number after querying first', async () => {
  const ctx = fixture();
  await request(ctx.service);
  await approve(ctx.service);
  const refundId = ctx.db.dump('refunds')[0]._id;
  const originalNumber = ctx.db.dump('refunds')[0].outRefundNo;
  ctx.setQueryState('ABNORMAL');
  const failed = await ctx.service.query({ refundId }, 'staff-a');
  assert.equal(failed.refund.status, 'FAILED');

  ctx.setQueryState('PROCESSING');
  const failedVersion = ctx.db.dump('refunds')[0].version;
  const pending = await ctx.service.retry({
    refundId, requestId: 'refund_retry_pending_1234', expectedVersion: failedVersion
  }, 'staff-a');
  assert.equal(pending.providerPending, true);
  assert.equal(pending.refund.status, 'FAILED');
  assert.equal(ctx.counts().createCalls, 1);

  ctx.setQueryOverride(() => { throw new Error('timeout'); });
  const pendingVersion = ctx.db.dump('refunds')[0].version;
  const unknown = await ctx.service.retry({
    refundId, requestId: 'refund_retry_unknown_1234', expectedVersion: pendingVersion
  }, 'staff-a');
  assert.equal(unknown.providerPending, true);
  assert.equal(unknown.refund.status, 'FAILED');
  assert.equal(ctx.counts().createCalls, 1);

  ctx.setQueryOverride(null);
  ctx.setQueryState('ABNORMAL');
  const version = ctx.db.dump('refunds')[0].version;
  const retried = await ctx.service.retry({
    refundId, requestId: 'refund_retry_1234', expectedVersion: version
  }, 'staff-a');
  assert.equal(retried.refund.status, 'PROCESSING');
  assert.equal(ctx.db.dump('refunds')[0].outRefundNo, originalNumber);
  assert.equal(ctx.counts().createCalls, 2);
  assert.ok(ctx.counts().queryCalls >= 2);
  await expectCode(ctx.service.retry({
    refundId, requestId: 'refund_retry_1234', expectedVersion: version
  }, 'admin-a'), 'REFUND_STATE_CONFLICT');
});

test('provider fact mismatch is quarantined without changing business state', async () => {
  const ctx = fixture();
  await request(ctx.service);
  await approve(ctx.service);
  const refund = ctx.db.dump('refunds')[0];
  ctx.setQueryOverride((outRefundNo, loaded) => ({
    state: 'SUCCESS', outRefundNo, outTradeNo: loaded.outTradeNo,
    transactionId: loaded.transactionId, mchId: 'wrong-merchant',
    amountCents: loaded.amountCents, totalCents: loaded.totalCents,
    currency: loaded.currency, providerRefundId: 'provider-mismatch', successTime: null
  }));
  await expectCode(ctx.service.query({ refundId: refund._id }, 'staff-a'), 'REFUND_FACT_MISMATCH');
  const stored = ctx.db.dump('refunds')[0];
  assert.equal(stored.status, 'PROCESSING');
  assert.equal(stored.manualReview, true);
  assert.equal(stored.errorCategory, 'FACT_MISMATCH');
  assert.equal(ctx.db.dump('security_events').length, 1);
  assert.equal(ctx.db.dump('orders')[0].refundStatus, 'PROCESSING');
  const version = stored.version;
  const auditCount = ctx.db.dump('audit_events').length;
  await expectCode(ctx.service.query({ refundId: refund._id }, 'admin-a'), 'REFUND_FACT_MISMATCH');
  assert.equal(ctx.db.dump('refunds')[0].version, version);
  assert.equal(ctx.db.dump('security_events').length, 1);
  assert.equal(ctx.db.dump('audit_events').length, auditCount);
});

test('signed creation facts are fully matched but never directly mark success', async () => {
  const ctx = fixture();
  await request(ctx.service);
  ctx.setCreateOverride((input, loaded) => ({
    providerStatus: 'SUCCESS', providerRefundId: 'provider-create-success',
    fact: {
      state: 'SUCCESS', outRefundNo: input.outRefundNo, outTradeNo: input.outTradeNo,
      transactionId: input.transactionId, mchId: loaded.mchId, amountCents: input.amountCents,
      totalCents: input.totalCents, currency: input.currency,
      providerRefundId: 'provider-create-success', successTime: new Date().toISOString()
    }
  }));
  const approved = await approve(ctx.service);
  assert.equal(approved.refund.status, 'PROCESSING');
  assert.equal(ctx.db.dump('orders')[0].refundStatus, 'PROCESSING');

  const mismatch = fixture();
  await request(mismatch.service);
  mismatch.setCreateOverride((input, loaded) => ({
    providerStatus: 'PROCESSING', providerRefundId: 'provider-create',
    fact: {
      state: 'PROCESSING', outRefundNo: input.outRefundNo, outTradeNo: input.outTradeNo,
      transactionId: input.transactionId, mchId: loaded.mchId, amountCents: input.amountCents + 1,
      totalCents: input.totalCents, currency: input.currency, providerRefundId: 'provider-create'
    }
  }));
  await expectCode(approve(mismatch.service), 'REFUND_FACT_MISMATCH');
  assert.equal(mismatch.db.dump('refunds')[0].manualReview, true);
  assert.equal(mismatch.db.dump('refunds')[0].status, 'PROCESSING');
});

test('staff APIs ignore event identity and require exactly one trusted role', async () => {
  const ctx = fixture();
  await request(ctx.service);
  const refundId = ctx.db.dump('refunds')[0]._id;
  await expectCode(ctx.service.staffList({ role: 'admin', isAdmin: true, openid: 'staff-a' }, 'owner-a'), 'REFUND_FORBIDDEN');
  await expectCode(ctx.service.review({
    refundId, requestId: 'refund_review_1234', expectedVersion: 1, decision: 'approve', role: 'admin'
  }, 'owner-a'), 'REFUND_FORBIDDEN');
  const page = await ctx.service.staffList({ limit: 20, status: 'REQUESTED' }, 'staff-a');
  assert.equal(page.refunds.length, 1);
  assert.equal(page.refunds[0].outTradeNo, undefined);
  assert.equal(page.refunds[0].version, 1);

  const legacy = fixture({ roles: [{ _id: 'legacy-staff', _openid: 'staff-a', role: 'staff' }] });
  await expectCode(legacy.service.staffList({}, 'staff-a'), 'REFUND_FORBIDDEN');
});
