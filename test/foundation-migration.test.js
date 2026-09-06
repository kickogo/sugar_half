'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  FIXED_VOUCHER_RULES, MemoryMigrationAdapter, normalizeOrder, normalizeRefund, normalizeUser, normalizeVoucher, runFoundationMigration
} = require('../scripts/migrations/foundation-v1');

test('migration defaults to dry-run and performs zero writes', async () => {
  const adapter = new MemoryMigrationAdapter({ orders: [{ _id: 'o1', status: 'PAID', totalPrice: 29.8 }] });
  const report = await runFoundationMigration({ adapter, collection: 'orders' });
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.wouldUpdate, 1);
  assert.equal(adapter.writeCount, 0);
  assert.equal(adapter.collections.orders[0].migrationVersion, undefined);
});

test('apply requires explicit confirmation', async () => {
  const adapter = new MemoryMigrationAdapter({ users: [] });
  await assert.rejects(runFoundationMigration({ adapter, collection: 'users', mode: 'apply' }), /confirmApply/);
});

test('apply resumes by opaque cursor and a second complete run is no-op', async () => {
  const adapter = new MemoryMigrationAdapter({ orders: [
    { _id: 'o2', status: 'PAID', subtotalCents: 1000, deliveryFeeCents: 0, totalPriceCents: 1000 },
    { _id: 'o1', status: 'PENDING_PAY', totalPrice: 20 }
  ] });
  const first = await runFoundationMigration({ adapter, collection: 'orders', mode: 'apply', confirmApply: true, pageSize: 1 });
  assert.equal(first.updated, 1);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor);
  const second = await runFoundationMigration({ adapter, collection: 'orders', mode: 'apply', confirmApply: true, pageSize: 1, cursor: first.nextCursor });
  assert.equal(second.updated, 1);
  const replay = await runFoundationMigration({ adapter, collection: 'orders', mode: 'apply', confirmApply: true, pageSize: 10 });
  assert.equal(replay.updated, 0);
  assert.equal(replay.skipped, 2);
  assert.equal(adapter.writeCount, 2);
});

test('legacy refund request restores only reliable prior status', () => {
  const reliable = normalizeOrder({
    _id: 'o1', status: 'REFUND_REQUESTED', subtotalCents: 1000, deliveryFeeCents: 0, totalPriceCents: 1000,
    statusHistory: [{ from: 'PAID', to: 'REFUND_REQUESTED', at: 1 }]
  });
  assert.equal(reliable.patch.status, 'PAID');
  assert.equal(reliable.patch.refundStatus, 'REQUESTED');
  const unknown = normalizeOrder({ _id: 'o2', status: 'REFUND_REQUESTED', totalPrice: 10 });
  assert.equal(unknown.patch.status, undefined);
  assert.equal(unknown.patch.manualReview, true);
  assert.equal(unknown.patch.fulfillmentPaused, true);
  assert.equal(unknown.manualReason, 'REFUND_STATUS_WITHOUT_PRIOR_STATE');
});

test('order migration derives fulfillment pause from the orthogonal refund state', () => {
  for (const refundStatus of ['REQUESTED', 'PROCESSING', 'FAILED', 'SUCCEEDED']) {
    const result = normalizeOrder({ _id: refundStatus, status: 'PAID', totalPriceCents: 1000, refundStatus });
    assert.equal(result.patch.fulfillmentPaused, true);
  }
  for (const refundStatus of ['NONE', 'REJECTED']) {
    const result = normalizeOrder({ _id: refundStatus, status: 'PAID', totalPriceCents: 1000, refundStatus, fulfillmentPaused: true });
    assert.equal(result.patch.fulfillmentPaused, false);
  }
});

test('refund migration canonicalizes the provider refund number without writing in dry-run', async () => {
  const legacy = {
    _id: 'r1', _openid: 'owner', orderId: 'o1', status: 'PROCESSING',
    amountCents: 1000, totalCents: 1000, externalRefundNo: 'old-refund-no'
  };
  const normalized = normalizeRefund(legacy);
  assert.equal(normalized.patch.outRefundNo, 'old-refund-no');
  assert.equal(normalized.patch.version, 1);
  const adapter = new MemoryMigrationAdapter({ refunds: [legacy] });
  const report = await runFoundationMigration({ adapter, collection: 'refunds' });
  assert.equal(report.wouldUpdate, 1);
  assert.equal(adapter.writeCount, 0);
});

test('refund migration isolates conflicting provider identities', () => {
  const result = normalizeRefund({
    _id: 'r1', _openid: 'owner', orderId: 'o1', status: 'FAILED', amountCents: 100, totalCents: 100,
    outRefundNo: 'new', externalRefundNo: 'old'
  });
  assert.deepEqual(result, { kind: 'manual', reason: 'CONFLICTING_REFUND_NUMBERS' });
});

test('refund migration rejects zero-value provider facts', () => {
  assert.deepEqual(normalizeRefund({
    _id: 'r-zero', _openid: 'owner', orderId: 'o1', status: 'PROCESSING', amountCents: 0, totalCents: 100
  }), { kind: 'conflict', reason: 'UNSAFE_REFUND_MONEY' });
  assert.deepEqual(normalizeRefund({
    _id: 'r-total-zero', _openid: 'owner', orderId: 'o1', status: 'PROCESSING', amountCents: 100, totalCents: 0
  }), { kind: 'conflict', reason: 'UNSAFE_REFUND_MONEY' });
});

test('unsafe legacy money becomes a conflict instead of being rounded', () => {
  assert.deepEqual(normalizeOrder({ _id: 'o1', status: 'PAID', totalPrice: 12.345 }), { kind: 'conflict', reason: 'UNSAFE_LEGACY_MONEY' });
  assert.deepEqual(normalizeOrder({ _id: 'o2', status: 'PAID' }), { kind: 'conflict', reason: 'MISSING_LEGACY_MONEY' });
  assert.deepEqual(normalizeOrder({ _id: 'o3', status: 'PAID', totalPriceCents: 1000, discountCents: 0.5 }), { kind: 'conflict', reason: 'UNSAFE_LEGACY_MONEY' });
  assert.deepEqual(normalizeOrder({ _id: 'o4', status: 'PAID', subtotalCents: 900, totalPriceCents: 1000 }), { kind: 'conflict', reason: 'INCONSISTENT_MONEY_TOTALS' });
  const discounted = normalizeOrder({ _id: 'o5', status: 'PAID', totalPriceCents: 900, discountCents: 100 });
  assert.equal(discounted.patch.subtotalCents, 1000);
});

test('migration isolates unknown state and invalid counters', () => {
  assert.deepEqual(normalizeOrder({ _id: 'o1', status: 'UNKNOWN', totalPriceCents: 1000 }), { kind: 'conflict', reason: 'UNKNOWN_ORDER_STATUS' });
  assert.deepEqual(normalizeOrder({ _id: 'o2', status: 'PAID', totalPriceCents: 1000, version: -1 }), { kind: 'conflict', reason: 'INVALID_VERSION' });
  assert.deepEqual(normalizeUser({ _id: 'u1', memberStatus: 'UNKNOWN' }), { kind: 'conflict', reason: 'UNKNOWN_MEMBER_STATUS' });
  assert.deepEqual(normalizeUser({ _id: 'u2', pointsDebt: 0.5 }), { kind: 'conflict', reason: 'INVALID_POINTS_DEBT' });
  const unknownRole = normalizeUser({ _id: 'u3', role: 'superuser' });
  assert.equal(unknownRole.patch.migrationVersion, undefined);
  assert.equal(unknownRole.manualReason, 'UNKNOWN_ROLE_REQUIRES_REVIEW');
});

test('legacy isAdmin never grants admin without a trusted role source', () => {
  const manual = normalizeUser({ _id: 'u1', _openid: 'open-1', isAdmin: true });
  assert.equal(manual.patch.role, undefined);
  assert.equal(manual.manualReason, 'LEGACY_ADMIN_REQUIRES_TRUSTED_SOURCE');
  const legacyStaff = normalizeUser({ _id: 'u2', _openid: 'open-2', isAdmin: false }, { trustedRoles: { 'open-2': 'staff' } });
  assert.equal(legacyStaff.patch.role, undefined);
  assert.equal(legacyStaff.manualReason, 'UNKNOWN_ROLE_REQUIRES_REVIEW');
  const trusted = normalizeUser({ _id: 'u4', _openid: 'open-4', isAdmin: false }, { trustedRoles: { 'open-4': 'admin' } });
  assert.equal(trusted.patch.role, 'admin');
  const untrustedRole = normalizeUser({ _id: 'u3', _openid: 'open-3', role: 'admin' });
  assert.equal(untrustedRole.patch.role, undefined);
  assert.equal(untrustedRole.patch.migrationVersion, undefined);
  assert.equal(untrustedRole.manualReason, 'LEGACY_ADMIN_REQUIRES_TRUSTED_SOURCE');
});

test('six voucher rules are fixed by ID and unknown IDs are manual', () => {
  assert.equal(Object.keys(FIXED_VOUCHER_RULES).length, 6);
  for (const id of Object.keys(FIXED_VOUCHER_RULES)) {
    const result = normalizeVoucher({ _id: id, title: 'arbitrary title' });
    assert.deepEqual(result.patch.usageRule, FIXED_VOUCHER_RULES[id]);
    assert.equal(result.patch.ruleVersion, 'voucher-rule-v1');
  }
  assert.deepEqual(normalizeVoucher({ _id: 'scores_007', title: '10元券' }), { kind: 'manual', reason: 'UNKNOWN_FIXED_VOUCHER_ID' });
});

test('migration report isolates CAS conflicts without leaking record contents', async () => {
  const adapter = new MemoryMigrationAdapter({ users: [{ _id: 'u1', _openid: 'secret-openid', isVIP: false }] });
  const originalUpdate = adapter.update.bind(adapter);
  adapter.update = async (...args) => {
    adapter.collections.users[0].updatedAt = 2;
    return originalUpdate(...args);
  };
  const report = await runFoundationMigration({ adapter, collection: 'users', mode: 'apply', confirmApply: true });
  assert.equal(report.conflicts, 1);
  assert.equal(JSON.stringify(report).includes('secret-openid'), false);
});

test('resume ordering is ordinal and invalid page sizes fail closed', async () => {
  const adapter = new MemoryMigrationAdapter({ orders: ['a', 'B', 'c', 'A'].map(_id => ({ _id, status: 'PAID', totalPriceCents: 1000 })) });
  let cursor;
  do {
    const report = await runFoundationMigration({ adapter, collection: 'orders', mode: 'apply', confirmApply: true, pageSize: 1, cursor });
    cursor = report.nextCursor;
  } while (cursor);
  assert.equal(adapter.writeCount, 4);
  assert.equal(adapter.collections.orders.every(order => order.migrationVersion === 'foundation-v1'), true);
  await assert.rejects(runFoundationMigration({ adapter, collection: 'orders', pageSize: 0 }), /invalid migration options/);
});
