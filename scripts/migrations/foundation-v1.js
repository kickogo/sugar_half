'use strict';

const crypto = require('crypto');
const { assertCents, readCents } = require('../../cloudfunctions/_shared/money');
const { encodeCursor, decodeCursor } = require('../../cloudfunctions/_shared/cursor');

const MIGRATION_VERSION = 'foundation-v1';
const DEFAULT_CURSOR_SECRET = 'fixture-only-foundation-migration-secret';
const VALID_ORDER_STATUSES = new Set(['PENDING_PAY', 'PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED', 'CANCELLED']);
const VALID_REFUND_STATUSES = new Set(['NONE', 'REQUESTED', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REJECTED']);
const VALID_MEMBER_STATUSES = new Set(['NONE', 'ACTIVE', 'SUSPENDED', 'EXPIRED']);
const VALID_ROLES = new Set(['customer', 'admin']);

const FIXED_VOUCHER_RULES = Object.freeze({
  scores_001: { type: 'AMOUNT_OFF', scope: 'SUBTOTAL', amountOffCents: 1000, minSubtotalCents: 5000 },
  scores_002: { type: 'AMOUNT_OFF', scope: 'SUBTOTAL', amountOffCents: 2000, minSubtotalCents: 10000 },
  scores_003: { type: 'AMOUNT_OFF', scope: 'SUBTOTAL', amountOffCents: 3000, minSubtotalCents: 15000 },
  scores_004: { type: 'AMOUNT_OFF', scope: 'SUBTOTAL', amountOffCents: 5000, minSubtotalCents: 20000 },
  scores_005: { type: 'PERCENT_OFF', scope: 'ITEM', discountBps: 8800, minSubtotalCents: 0, applicableSizes: ['8寸', '10寸'] },
  scores_006: { type: 'PERCENT_OFF', scope: 'SUBTOTAL', discountBps: 8000, minSubtotalCents: 0 }
});

function recordHash(record) {
  return crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex');
}

function sameValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function reliablePreRefundStatus(order) {
  if (!Array.isArray(order.statusHistory)) return null;
  for (let index = order.statusHistory.length - 1; index >= 0; index -= 1) {
    const event = order.statusHistory[index];
    if (event && event.to === 'REFUND_REQUESTED' && VALID_ORDER_STATUSES.has(event.from)) return event.from;
  }
  return null;
}

function normalizeOrder(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) return { kind: 'conflict', reason: 'MALFORMED_RECORD' };
  if (order.migrationVersion === MIGRATION_VERSION) return { kind: 'skip', reason: 'ALREADY_MIGRATED' };
  if (order.totalPriceCents === undefined && order.totalPrice === undefined) {
    return { kind: 'conflict', reason: 'MISSING_LEGACY_MONEY' };
  }
  let subtotalCents;
  let deliveryFeeCents;
  let totalPriceCents;
  let discountCents;
  try {
    deliveryFeeCents = readCents(order, 'deliveryFeeCents', 'deliveryFee', 0);
    totalPriceCents = readCents(order, 'totalPriceCents', 'totalPrice', 0);
    discountCents = order.discountCents === undefined ? 0 : assertCents(order.discountCents, 'discountCents');
    if (order.subtotalCents !== undefined || order.subtotal !== undefined) {
      subtotalCents = readCents(order, 'subtotalCents', 'subtotal', 0);
    } else {
      subtotalCents = totalPriceCents + discountCents - deliveryFeeCents;
      if (!Number.isSafeInteger(subtotalCents) || subtotalCents < 0) throw new Error('negative subtotal');
    }
  } catch (_) {
    return { kind: 'conflict', reason: 'UNSAFE_LEGACY_MONEY' };
  }
  if (subtotalCents - discountCents + deliveryFeeCents !== totalPriceCents) {
    return { kind: 'conflict', reason: 'INCONSISTENT_MONEY_TOTALS' };
  }
  if (order.version !== undefined && (!Number.isSafeInteger(order.version) || order.version < 0)) {
    return { kind: 'conflict', reason: 'INVALID_VERSION' };
  }
  if (order.status !== 'REFUND_REQUESTED' && !VALID_ORDER_STATUSES.has(order.status)) {
    return { kind: 'conflict', reason: 'UNKNOWN_ORDER_STATUS' };
  }
  if (order.refundStatus !== undefined && !VALID_REFUND_STATUSES.has(order.refundStatus)) {
    return { kind: 'conflict', reason: 'UNKNOWN_REFUND_STATUS' };
  }
  const patch = {
    subtotalCents,
    discountCents,
    deliveryFeeCents,
    totalPriceCents,
    version: Number.isSafeInteger(order.version) && order.version >= 0 ? order.version : 0,
    migrationVersion: MIGRATION_VERSION
  };
  let manualReason = null;
  if (order.status === 'REFUND_REQUESTED') {
    patch.refundStatus = 'REQUESTED';
    const previousStatus = reliablePreRefundStatus(order);
    if (previousStatus) {
      patch.status = previousStatus;
      patch.fulfillmentPaused = true;
    } else {
      patch.manualReview = true;
      patch.fulfillmentPaused = true;
      patch.legacyStatusEvidence = 'REFUND_REQUESTED';
      delete patch.migrationVersion;
      manualReason = 'REFUND_STATUS_WITHOUT_PRIOR_STATE';
    }
  } else {
    const normalizedRefundStatus = order.refundStatus || 'NONE';
    if (order.refundStatus === undefined) patch.refundStatus = normalizedRefundStatus;
    patch.fulfillmentPaused = ['REQUESTED', 'PROCESSING', 'FAILED', 'SUCCEEDED'].includes(normalizedRefundStatus);
  }
  return { kind: 'update', patch, manualReason };
}

function normalizeUser(user, context = {}) {
  if (!user || typeof user !== 'object' || Array.isArray(user)) return { kind: 'conflict', reason: 'MALFORMED_RECORD' };
  if (user.migrationVersion === MIGRATION_VERSION) return { kind: 'skip', reason: 'ALREADY_MIGRATED' };
  if (user.memberStatus !== undefined && !VALID_MEMBER_STATUSES.has(user.memberStatus)) {
    return { kind: 'conflict', reason: 'UNKNOWN_MEMBER_STATUS' };
  }
  if (user.pointsDebt !== undefined && (!Number.isSafeInteger(user.pointsDebt) || user.pointsDebt < 0)) {
    return { kind: 'conflict', reason: 'INVALID_POINTS_DEBT' };
  }
  const patch = {
    memberStatus: typeof user.memberStatus === 'string' ? user.memberStatus : (user.isVIP === true ? 'ACTIVE' : 'NONE'),
    pointsDebt: Number.isSafeInteger(user.pointsDebt) && user.pointsDebt >= 0 ? user.pointsDebt : 0,
    migrationVersion: MIGRATION_VERSION
  };
  const trustedRole = context.trustedRoles && Object.prototype.hasOwnProperty.call(context.trustedRoles, user._openid)
    ? context.trustedRoles[user._openid]
    : undefined;
  if (VALID_ROLES.has(trustedRole)) patch.role = trustedRole;
  else if (trustedRole !== undefined) {
    patch.roleMigrationReview = true;
    delete patch.migrationVersion;
    return { kind: 'update', patch, manualReason: 'UNKNOWN_ROLE_REQUIRES_REVIEW' };
  }
  else if (user.role === 'customer') patch.role = 'customer';
  else if (user.isAdmin === true || ['staff', 'admin'].includes(user.role)) {
    patch.roleMigrationReview = true;
    delete patch.migrationVersion;
    return { kind: 'update', patch, manualReason: 'LEGACY_ADMIN_REQUIRES_TRUSTED_SOURCE' };
  } else if (user.role !== undefined || (user.isAdmin !== undefined && typeof user.isAdmin !== 'boolean')) {
    patch.roleMigrationReview = true;
    delete patch.migrationVersion;
    return { kind: 'update', patch, manualReason: 'UNKNOWN_ROLE_REQUIRES_REVIEW' };
  } else patch.role = 'customer';
  return { kind: 'update', patch };
}

function normalizeVoucher(item) {
  if (item.migrationVersion === MIGRATION_VERSION) return { kind: 'skip', reason: 'ALREADY_MIGRATED' };
  const rule = FIXED_VOUCHER_RULES[item._id];
  if (!rule) {
    return /^scores_/i.test(String(item._id || ''))
      ? { kind: 'manual', reason: 'UNKNOWN_FIXED_VOUCHER_ID' }
      : { kind: 'skip', reason: 'NOT_FOUNDATION_VOUCHER' };
  }
  return { kind: 'update', patch: { usageRule: rule, ruleVersion: 'voucher-rule-v1', migrationVersion: MIGRATION_VERSION } };
}

function normalizeRefund(refund) {
  if (!refund || typeof refund !== 'object' || Array.isArray(refund)) return { kind: 'conflict', reason: 'MALFORMED_RECORD' };
  if (refund.migrationVersion === MIGRATION_VERSION) return { kind: 'skip', reason: 'ALREADY_MIGRATED' };
  if (!refund.orderId || !refund._openid) return { kind: 'conflict', reason: 'MISSING_REFUND_IDENTITY' };
  if (!VALID_REFUND_STATUSES.has(refund.status) || refund.status === 'NONE') {
    return { kind: 'conflict', reason: 'UNKNOWN_REFUND_STATUS' };
  }
  for (const field of ['amountCents', 'totalCents']) {
    if (!Number.isSafeInteger(refund[field]) || refund[field] <= 0) return { kind: 'conflict', reason: 'UNSAFE_REFUND_MONEY' };
  }
  if (refund.amountCents > refund.totalCents) return { kind: 'conflict', reason: 'INCONSISTENT_REFUND_MONEY' };
  if (refund.version !== undefined && (!Number.isSafeInteger(refund.version) || refund.version < 1)) {
    return { kind: 'conflict', reason: 'INVALID_VERSION' };
  }
  if (refund.outRefundNo && refund.externalRefundNo && refund.outRefundNo !== refund.externalRefundNo) {
    return { kind: 'manual', reason: 'CONFLICTING_REFUND_NUMBERS' };
  }
  const patch = {
    version: refund.version || 1,
    manualReview: refund.manualReview === true,
    history: Array.isArray(refund.history) ? refund.history : [],
    migrationVersion: MIGRATION_VERSION
  };
  if (!refund.outRefundNo && refund.externalRefundNo) patch.outRefundNo = refund.externalRefundNo;
  return { kind: 'update', patch };
}

const NORMALIZERS = Object.freeze({ orders: normalizeOrder, refunds: normalizeRefund, users: normalizeUser, scores_store: normalizeVoucher });

class MemoryMigrationAdapter {
  constructor(collections = {}) {
    this.collections = Object.fromEntries(Object.entries(collections).map(([name, rows]) => [name, rows.map(row => ({ ...row }))]));
    this.writeCount = 0;
  }

  async scan(collection, afterId, limit) {
    return (this.collections[collection] || [])
      .filter(row => typeof row._id === 'string' && (!afterId || compareIds(row._id, afterId) > 0))
      .sort((left, right) => compareIds(left._id, right._id))
      .slice(0, limit)
      .map(row => ({ ...row }));
  }

  async update(collection, id, expectedHash, patch) {
    const rows = this.collections[collection] || [];
    const index = rows.findIndex(row => row._id === id);
    if (index < 0 || recordHash(rows[index]) !== expectedHash) {
      const error = new Error('record changed during migration');
      error.code = 'VERSION_CONFLICT';
      throw error;
    }
    rows[index] = { ...rows[index], ...patch };
    this.writeCount += 1;
  }
}

function compareIds(left, right) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

async function runFoundationMigration(options = {}) {
  const adapter = options.adapter;
  const collection = options.collection;
  const mode = options.mode || 'dry-run';
  const pageSize = options.pageSize === undefined ? 100 : options.pageSize;
  const cursorSecret = options.cursorSecret || DEFAULT_CURSOR_SECRET;
  if (!adapter || typeof adapter.scan !== 'function' || typeof adapter.update !== 'function' || !NORMALIZERS[collection] ||
      !['dry-run', 'apply'].includes(mode) || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) {
    throw new Error('invalid migration options');
  }
  if (mode === 'apply' && options.confirmApply !== true) throw new Error('apply requires confirmApply=true');
  let afterId = null;
  if (options.cursor) {
    const decoded = decodeCursor(options.cursor, cursorSecret, ['collection', '_id']);
    if (decoded.collection !== collection || typeof decoded._id !== 'string' || !decoded._id) throw new Error('cursor collection mismatch');
    afterId = decoded._id;
  }
  const rows = await adapter.scan(collection, afterId, pageSize + 1);
  const hasMore = rows.length > pageSize;
  const page = rows.slice(0, pageSize);
  const report = {
    migrationVersion: MIGRATION_VERSION, collection, mode, scanned: page.length,
    wouldUpdate: 0, updated: 0, skipped: 0, conflicts: 0, manualReview: 0,
    details: [], hasMore, nextCursor: null
  };
  for (const record of page) {
    const decision = NORMALIZERS[collection](record, options);
    if (decision.kind === 'skip') {
      report.skipped += 1;
      report.details.push({ id: record._id, result: 'skipped', reason: decision.reason });
      continue;
    }
    if (decision.kind === 'conflict') {
      report.conflicts += 1;
      report.details.push({ id: record._id, result: 'conflict', reason: decision.reason });
      continue;
    }
    if (decision.kind === 'manual') {
      report.manualReview += 1;
      report.details.push({ id: record._id, result: 'manual_review', reason: decision.reason });
      continue;
    }
    if (decision.manualReason) report.manualReview += 1;
    if (Object.entries(decision.patch).every(([key, value]) => sameValue(record[key], value))) {
      report.skipped += 1;
      report.details.push({ id: record._id, result: 'skipped', reason: 'NO_CHANGE' });
      continue;
    }
    if (mode === 'dry-run') {
      report.wouldUpdate += 1;
      report.details.push({ id: record._id, result: decision.manualReason ? 'would_update_manual_review' : 'would_update', reason: decision.manualReason || undefined });
    } else {
      try {
        await adapter.update(collection, record._id, recordHash(record), decision.patch);
        report.updated += 1;
        report.details.push({ id: record._id, result: decision.manualReason ? 'updated_manual_review' : 'updated', reason: decision.manualReason || undefined });
      } catch (error) {
        report.conflicts += 1;
        report.details.push({ id: record._id, result: 'conflict', reason: error.code === 'VERSION_CONFLICT' ? error.code : 'WRITE_FAILED' });
      }
    }
  }
  if (hasMore && page.length) report.nextCursor = encodeCursor({ collection, _id: page[page.length - 1]._id }, cursorSecret);
  return report;
}

module.exports = {
  MIGRATION_VERSION, FIXED_VOUCHER_RULES, MemoryMigrationAdapter,
  normalizeOrder, normalizeRefund, normalizeUser, normalizeVoucher, runFoundationMigration, recordHash
};
