'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { AppError, success, failure, fromError } = require('../cloudfunctions/_shared/errors');
const { assertCents, yuanToCents, readCents } = require('../cloudfunctions/_shared/money');
const { resolvePrincipal, requireRole } = require('../cloudfunctions/_shared/identity');
const { FOUNDATION_FLAGS, readFlag, snapshotFlags } = require('../cloudfunctions/_shared/feature-flags');
const { encodeCursor, decodeCursor } = require('../cloudfunctions/_shared/cursor');
const { MemoryIdempotencyStore, executeIdempotent } = require('../cloudfunctions/_shared/idempotency');
const { MemoryCasStore } = require('../cloudfunctions/_shared/cas');
const { appendAuditEvent, buildAuditEvent } = require('../cloudfunctions/_shared/audit');
const { buildOutboxEvent, enqueueOutboxEvent } = require('../cloudfunctions/_shared/outbox');
const { normalizeOrderForRead, normalizeUserForRead, normalizeBenefitForRead } = require('../cloudfunctions/_shared/compat');

test('money contract accepts safe integer cents and lossless legacy yuan only', () => {
  assert.equal(assertCents(1099), 1099);
  assert.equal(yuanToCents(10.99), 1099);
  assert.equal(readCents({ totalPrice: 29.8 }, 'totalPriceCents', 'totalPrice'), 2980);
  assert.throws(() => assertCents(10.1), error => error.code === 'INVALID_ARGUMENT');
  assert.throws(() => yuanToCents(12.345), error => error.code === 'INVALID_ARGUMENT');
});

test('response envelope never exposes internal errors', () => {
  assert.deepEqual(success({ id: 'o1' }), { success: true, data: { id: 'o1' } });
  assert.deepEqual(success({ id: 'o1' }, { success: false, code: 'FORBIDDEN', pageSize: 10 }), {
    success: true, data: { id: 'o1' }, pageSize: 10
  });
  assert.deepEqual(failure('FORBIDDEN'), { success: false, code: 'FORBIDDEN', errMsg: '无权执行此操作' });
  assert.deepEqual(failure('FORBIDDEN', 'database password'), { success: false, code: 'FORBIDDEN', errMsg: '无权执行此操作' });
  assert.deepEqual(fromError(new Error('database password')), { success: false, code: 'INTERNAL_ERROR', errMsg: '服务暂时不可用' });
});

test('trusted identity ignores legacy isAdmin for authorization and rejects forged identity fields', async () => {
  const cloud = { getWXContext: () => ({ OPENID: 'trusted-openid' }) };
  const roleStore = { findByOpenid: async () => null };
  const principal = await resolvePrincipal({ cloud, event: { action: 'read' }, roleStore });
  assert.deepEqual(principal, { openid: 'trusted-openid', role: 'customer' });
  assert.throws(() => requireRole(principal, 'admin'), error => error.code === 'FORBIDDEN');
  let securityEvent;
  await assert.rejects(
    resolvePrincipal({ cloud, event: { OPENID: 'forged', role: 'admin', isAdmin: true }, roleStore, onSecurityEvent: async event => { securityEvent = event; } }),
    error => error.code === 'FORBIDDEN'
  );
  assert.equal(securityEvent.actorOpenid, undefined);
  assert.equal(securityEvent.actorHash.length, 64);
  assert.deepEqual(securityEvent.fields, ['OPENID', 'role', 'isAdmin']);
});

test('feature flags fail closed for missing, unknown, and invalid values', () => {
  assert.equal(readFlag({}, 'ENABLE_REAL_PAYMENT'), false);
  assert.equal(readFlag({ ENABLE_REAL_PAYMENT: 'TRUE' }, 'ENABLE_REAL_PAYMENT'), false);
  assert.equal(readFlag({ ENABLE_REAL_PAYMENT: 1 }, 'ENABLE_REAL_PAYMENT'), false);
  assert.equal(readFlag({ ENABLE_REAL_PAYMENT: 'true' }, 'ENABLE_REAL_PAYMENT'), true);
  assert.equal(Object.values(snapshotFlags(null)).every(value => value === false), true);
  assert.equal(FOUNDATION_FLAGS.length, 6);
});

test('cursor includes complete keys and detects tampering', () => {
  const secret = 'test-cursor-secret-at-least-sixteen';
  const cursor = encodeCursor({ createdAt: 100, _id: 'row-1' }, secret);
  assert.deepEqual(decodeCursor(cursor, secret, ['createdAt', '_id']), { createdAt: 100, _id: 'row-1' });
  const tampered = `${cursor.slice(0, -1)}${cursor.endsWith('a') ? 'b' : 'a'}`;
  assert.throws(() => decodeCursor(tampered, secret, ['createdAt', '_id']), error => error.code === 'INVALID_CURSOR');
  assert.throws(() => encodeCursor({ createdAt: 1n, _id: 'row-1' }, secret), error => error.code === 'INVALID_CURSOR');
  assert.throws(() => encodeCursor({ _id: 'row-1' }, ''), error => error.code === 'CONFIG_DISABLED');
});

test('idempotency replays sequential and concurrent calls exactly once', async () => {
  const store = new MemoryIdempotencyStore();
  let effects = 0;
  const options = { store, domain: 'order_create', ownerId: 'owner-hash', key: 'request-1', payload: { b: 2, a: 1 } };
  const effect = async () => { effects += 1; await new Promise(resolve => setImmediate(resolve)); return { orderId: 'o1' }; };
  const [first, concurrent] = await Promise.all([
    executeIdempotent({ ...options, effect }),
    executeIdempotent({ ...options, effect })
  ]);
  const replay = await executeIdempotent({ ...options, payload: { a: 1, b: 2 }, effect });
  assert.equal(effects, 1);
  assert.equal(first.idempotent, false);
  assert.equal(concurrent.idempotent, true);
  assert.equal(replay.idempotent, true);
  assert.equal([...store.records.keys()].some(recordKey => recordKey.includes('owner-hash')), false);
});

test('idempotency rejects conflicting payload and isolates domains', async () => {
  const store = new MemoryIdempotencyStore();
  const base = { store, ownerId: 'owner', key: 'same-key', effect: async () => 'ok' };
  await executeIdempotent({ ...base, domain: 'order_create', payload: { value: 1 } });
  await assert.rejects(executeIdempotent({ ...base, domain: 'order_create', payload: { value: 2 } }), error => error.code === 'IDEMPOTENCY_CONFLICT');
  const separate = await executeIdempotent({ ...base, domain: 'refund_operation', payload: { value: 2 } });
  assert.equal(separate.idempotent, false);
});

test('idempotency rejects lossy payloads and awaits asynchronous persistence', async () => {
  let effects = 0;
  const base = { domain: 'order_create', ownerId: 'owner', key: 'request', effect: async () => { effects += 1; return 'ok'; } };
  await assert.rejects(executeIdempotent({ ...base, store: new MemoryIdempotencyStore(), payload: { missing: undefined } }), error => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(executeIdempotent({ ...base, store: new MemoryIdempotencyStore(), payload: { value: Number.NaN } }), error => error.code === 'INVALID_ARGUMENT');
  assert.equal(effects, 0);

  const backing = new MemoryIdempotencyStore();
  let persisted = false;
  const asyncStore = {
    acquire: async (...args) => backing.acquire(...args),
    complete: async (...args) => { await new Promise(resolve => setImmediate(resolve)); backing.complete(...args); persisted = true; },
    fail: async (...args) => backing.fail(...args)
  };
  const result = await executeIdempotent({ ...base, store: asyncStore, payload: { value: 1 } });
  assert.equal(result.idempotent, false);
  assert.equal(persisted, true);
});

test('CAS permits one update for a version under concurrent intent', async () => {
  const store = new MemoryCasStore([{ _id: 'order-1', version: 2, status: 'PAID' }]);
  const attempts = await Promise.allSettled([
    Promise.resolve().then(() => store.update('order-1', 2, { status: 'BAKING' })),
    Promise.resolve().then(() => store.update('order-1', 2, { status: 'CANCELLED' }))
  ]);
  assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter(item => item.status === 'rejected' && item.reason.code === 'VERSION_CONFLICT').length, 1);
  assert.equal(store.read('order-1').version, 3);
  assert.throws(() => store.update('order-1', -1, { status: 'PAID' }), error => error.code === 'VERSION_CONFLICT');
  assert.throws(() => store.update('order-1', 3, { version: 99 }), error => error.code === 'INVALID_ARGUMENT');
});

test('audit and outbox builders omit raw identities and third-party payloads', () => {
  const audit = buildAuditEvent({ actorOpenid: 'openid-secret', action: 'ROLE_WRITE', resourceType: 'role', resourceId: 'r1', createdAt: 1 });
  assert.equal(audit.actorOpenid, undefined);
  assert.equal(JSON.stringify(audit).includes('openid-secret'), false);
  const outbox = buildOutboxEvent({ eventType: 'ORDER_CREATED', aggregateType: 'order', aggregateId: 'o1', idempotencyKey: 'k1', payload: { paymentCipher: 'secret' }, createdAt: 1 });
  assert.equal(outbox.payload, undefined);
  assert.equal(outbox.status, 'PENDING');
  assert.throws(() => buildAuditEvent({ action: '', resourceType: 'order', resourceId: 'o1' }), error => error.code === 'INVALID_ARGUMENT');
  assert.throws(() => buildOutboxEvent({ eventType: 'ORDER_CREATED', aggregateId: ' ', idempotencyKey: 'k1' }), error => error.code === 'INVALID_ARGUMENT');
});

test('audit and outbox append through additive stores and propagate write failures', async () => {
  const rows = [];
  const store = { add: async row => { rows.push(row); } };
  await appendAuditEvent(store, { actorOpenid: 'secret', action: 'READ', resourceType: 'order', resourceId: 'o1', createdAt: 1 });
  await enqueueOutboxEvent(store, { eventType: 'ORDER_CREATED', aggregateId: 'o1', idempotencyKey: 'k1', createdAt: 1 });
  assert.equal(rows.length, 2);
  assert.equal(JSON.stringify(rows).includes('secret'), false);
  const failingStore = { add: async () => { throw new Error('write failed'); } };
  await assert.rejects(appendAuditEvent(failingStore, { action: 'READ', resourceType: 'order', resourceId: 'o1' }), /write failed/);
});

test('legacy records receive safe read defaults without changing old fields', () => {
  const order = normalizeOrderForRead({ _id: 'o1', totalPrice: 20, status: 'PAID' });
  assert.equal(order.subtotalCents, 2000);
  assert.equal(order.totalPriceCents, 2000);
  assert.equal(order.discountCents, 0);
  assert.equal(order.refundStatus, 'NONE');
  const user = normalizeUserForRead({ _id: 'u1', isVIP: true, isAdmin: true });
  assert.equal(user.memberStatus, 'ACTIVE');
  assert.equal(user.role, 'customer');
  assert.equal(user.pointsDebt, 0);
  assert.equal(normalizeUserForRead({ _id: 'u2', role: 'admin' }).role, 'customer');
  assert.throws(() => normalizeOrderForRead({ _id: 'o2', subtotalCents: 1000, totalPriceCents: 900, discountCents: 0 }), error => error.code === 'INVALID_ARGUMENT');
  assert.throws(() => normalizeOrderForRead({ _id: 'o3', totalPriceCents: 1000, discountCents: 0.5 }), error => error.code === 'INVALID_ARGUMENT');
  const benefit = normalizeBenefitForRead({ _id: 'b1', status: 'ACTIVE' });
  assert.equal(benefit.usageRule, null);
  assert.equal(benefit.ruleVersion, null);
});
