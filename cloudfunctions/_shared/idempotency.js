'use strict';

const crypto = require('crypto');
const { AppError } = require('./errors');

const IDEMPOTENCY_DOMAINS = Object.freeze([
  'order_create', 'payment_event', 'refund_operation',
  'benefit_operation', 'points_ledger', 'operations_action'
]);

function stableValue(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new AppError('INVALID_ARGUMENT');
    return value;
  }
  if (!value || typeof value !== 'object') throw new AppError('INVALID_ARGUMENT');
  if (seen.has(value)) throw new AppError('INVALID_ARGUMENT');
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.keys(value).some(key => !/^\d+$/.test(key) || Number(key) >= value.length) ||
          Array.from({ length: value.length }, (_, index) => index).some(index => !Object.prototype.hasOwnProperty.call(value, index))) {
        throw new AppError('INVALID_ARGUMENT');
      }
      return value.map(item => stableValue(item, seen));
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new AppError('INVALID_ARGUMENT');
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key], seen)]));
  } finally {
    seen.delete(value);
  }
}

function payloadHash(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(stableValue(payload))).digest('hex');
}

function ownerHash(ownerId) {
  return crypto.createHash('sha256').update(ownerId).digest('hex');
}

class MemoryIdempotencyStore {
  constructor() { this.records = new Map(); }

  acquire(recordKey, hash) {
    const existing = this.records.get(recordKey);
    if (existing) {
      if (existing.payloadHash !== hash) return { kind: 'conflict' };
      return existing.state === 'done'
        ? { kind: 'replay', result: existing.result }
        : { kind: 'wait', promise: existing.promise };
    }
    let resolve;
    let reject;
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    promise.catch(() => {});
    this.records.set(recordKey, { state: 'pending', payloadHash: hash, promise, resolve, reject });
    return { kind: 'owner' };
  }

  complete(recordKey, result) {
    const record = this.records.get(recordKey);
    record.state = 'done';
    record.result = result;
    record.resolve(result);
  }

  fail(recordKey, error) {
    const record = this.records.get(recordKey);
    this.records.delete(recordKey);
    record.reject(error);
  }
}

async function executeIdempotent(options) {
  const { store, domain, ownerId, key, payload, effect } = options || {};
  if (!store || !IDEMPOTENCY_DOMAINS.includes(domain) || typeof ownerId !== 'string' || !ownerId || ownerId.length > 512 ||
      typeof key !== 'string' || !key || key.length > 128 || payload === undefined || typeof effect !== 'function') {
    throw new AppError('INVALID_ARGUMENT');
  }
  const recordKey = `${domain}:${ownerHash(ownerId)}:${key}`;
  if (typeof store.acquire !== 'function' || typeof store.complete !== 'function' || typeof store.fail !== 'function') {
    throw new AppError('INVALID_ARGUMENT');
  }
  const acquired = await store.acquire(recordKey, payloadHash(payload));
  if (!acquired || !['conflict', 'replay', 'wait', 'owner'].includes(acquired.kind)) {
    throw new AppError('INTERNAL_ERROR');
  }
  if (acquired.kind === 'conflict') throw new AppError('IDEMPOTENCY_CONFLICT');
  if (acquired.kind === 'replay') return { result: acquired.result, idempotent: true };
  if (acquired.kind === 'wait') {
    if (!acquired.promise || typeof acquired.promise.then !== 'function') throw new AppError('INTERNAL_ERROR');
    return { result: await acquired.promise, idempotent: true };
  }
  try {
    const result = await effect();
    await store.complete(recordKey, result);
    return { result, idempotent: false };
  } catch (error) {
    await store.fail(recordKey, error);
    throw error;
  }
}

module.exports = { IDEMPOTENCY_DOMAINS, MemoryIdempotencyStore, executeIdempotent, ownerHash, payloadHash };
