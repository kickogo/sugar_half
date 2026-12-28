'use strict';

const {
  STAFF_ROLES,
  decodeCursor,
  encodeCursor,
  forbiddenIdentityFields,
  normalizePageSize,
  normalizeStatus,
  staffOrderDetail,
  staffOrderSummary
} = require('./core');

const BLOCKING_REFUND_STATUSES = Object.freeze(['REQUESTED', 'PROCESSING', 'FAILED', 'SUCCEEDED']);

function createStaffService(options) {
  const {
    db,
    command,
    BusinessError,
    deterministicId,
    eventDocumentId,
    fullAddress,
    nextStatus,
    validateId,
    validateRequestId,
    hash,
    env = process.env,
    now = Date.now
  } = options;

  const fail = (code, message) => new BusinessError(code, message);
  const actorHash = openid => hash(openid);

  async function document(collection, id, source = db) {
    const result = await source.collection(collection).where({ _id: id }).limit(2).get();
    const rows = result.data || [];
    if (rows.length > 1) throw new Error(`Duplicate ${collection} document id`);
    return rows.length === 1 ? rows[0] : null;
  }

  async function roleFor(openid) {
    const result = await db.collection('roles').where({ _openid: openid }).limit(2).get();
    const rows = result.data || [];
    if (rows.length !== 1 || !STAFF_ROLES.includes(rows[0].role)) return null;
    return rows[0].role;
  }

  function featureEnabled() {
    return env.FEATURE_STAFF_ENABLED === 'true';
  }

  async function recordSecurity(reason, event, openid, resourceId, fieldNames) {
    const at = now();
    const action = event && typeof event.action === 'string' ? event.action : 'unknown';
    const identityHash = actorHash(openid);
    const requestHash = hash(event && (event.requestId || event.eventId));
    const id = deterministicId('sec', 'staff', reason, identityHash, action, resourceId || '', requestHash);
    try {
      const data = {
        actorHash: identityHash,
        eventType: 'STAFF_ACCESS_VIOLATION',
        reason,
        action,
        resourceId: resourceId || null,
        requestIdHash: requestHash || null,
        createdAt: at
      };
      if (fieldNames && fieldNames.length) data.fieldNames = fieldNames;
      await db.collection('security_events').doc(id).set({ data });
    } catch (_) {
      // Security evidence must not weaken the primary fail-closed decision.
    }
  }

  async function rejectForgedIdentity(event, openid) {
    const fields = forbiddenIdentityFields(event);
    if (!fields.length) return;
    await recordSecurity('FORGED_IDENTITY_FIELDS', event, openid, event.orderId || event.refundId, fields);
    throw fail('STAFF_FORBIDDEN', 'Staff identity must come from the trusted cloud context');
  }

  async function capabilities(event, openid) {
    await rejectForgedIdentity(event, openid);
    const role = await roleFor(openid);
    if (!role) return { staffEnabled: false, canUseStaffWorkbench: false, role: null };
    const staffEnabled = featureEnabled();
    return { staffEnabled, canUseStaffWorkbench: staffEnabled, role };
  }

  async function authorize(event, openid) {
    await rejectForgedIdentity(event, openid);
    const role = await roleFor(openid);
    if (!role) {
      await recordSecurity('STAFF_FORBIDDEN', event, openid, event.orderId || event.refundId);
      throw fail('STAFF_FORBIDDEN', 'This action requires a unique admin role');
    }
    if (!featureEnabled()) throw fail('STAFF_DISABLED', 'The staff workbench is disabled');
    return { role, actorHash: actorHash(openid) };
  }

  async function orderList(event, openid) {
    await authorize(event, openid);
    const status = normalizeStatus(event.status, BusinessError);
    const pageSize = normalizePageSize(event.pageSize, BusinessError);
    const cursor = decodeCursor(event.cursor, status, BusinessError);
    const filters = [];
    if (status) filters.push({ status });
    if (cursor) filters.push(command.or([
      { updatedAt: command.lt(cursor.updatedAt) },
      command.and([{ updatedAt: cursor.updatedAt }, { _id: command.lt(cursor._id) }])
    ]));
    const criteria = filters.length > 1 ? command.and(filters) : filters[0];
    const orders = db.collection('orders');
    const result = await (criteria ? orders.where(criteria) : orders)
      .orderBy('updatedAt', 'desc').orderBy('_id', 'desc').limit(pageSize + 1).get();
    const rows = result.data || [];
    const page = rows.slice(0, pageSize);
    const hasMore = rows.length > pageSize;
    return {
      orders: page.map(staffOrderSummary),
      hasMore,
      nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1], status) : null
    };
  }

  async function orderDetail(event, openid) {
    await authorize(event, openid);
    const orderId = validateId(event.orderId, 'orderId');
    const order = await document('orders', orderId);
    if (!order) {
      await recordSecurity('STAFF_ORDER_NOT_FOUND', event, openid, orderId);
      throw fail('STAFF_ORDER_NOT_FOUND', 'Order does not exist');
    }
    return { order: staffOrderDetail(order, fullAddress) };
  }

  function stateConflict(reason, message) {
    const error = fail('STAFF_ORDER_STATE_CONFLICT', message);
    error.staffSecurityReason = reason;
    return error;
  }

  async function auditAdvance(source, orderId, transitionId, requestId, identity, at) {
    const id = deterministicId('aud', 'staff-order', orderId, transitionId);
    await source.collection('audit_events').doc(id).set({ data: {
      actorHash: identity.actorHash,
      actorRole: identity.role,
      action: 'STAFF_ORDER_ADVANCE',
      resourceType: 'order',
      resourceId: orderId,
      resultCode: 'SUCCEEDED',
      requestIdHash: hash(requestId),
      createdAt: at
    } });
  }

  function replayResult(record, order, identity, requestIdHash) {
    if (!record || record.domain !== 'staff_order_advance'
      || record.ownerHash !== identity.actorHash
      || record.idempotencyKey !== requestIdHash
      || record.status !== 'COMPLETED'
      || !record.result || typeof record.result !== 'object') {
      throw new Error('Invalid staff order idempotency record');
    }
    return {
      order: staffOrderDetail({ ...order, ...record.result }, fullAddress),
      idempotent: true
    };
  }

  async function orderAdvance(event, openid) {
    const identity = await authorize(event, openid);
    const orderId = validateId(event.orderId, 'orderId');
    const requestId = validateRequestId(event.requestId);
    if (Object.prototype.hasOwnProperty.call(event, 'status')
      || Object.prototype.hasOwnProperty.call(event, 'nextStatus')
      || Object.prototype.hasOwnProperty.call(event, 'targetStatus')) {
      throw fail('INVALID_ARGUMENT', 'The next order status is server-controlled');
    }
    if (!Number.isSafeInteger(event.expectedVersion) || event.expectedVersion < 1) {
      throw fail('INVALID_ARGUMENT', 'expectedVersion is invalid');
    }
    const requestIdHash = hash(requestId);
    const actorRequestId = deterministicId('staffreq', openid, requestId);
    const transitionId = eventDocumentId(orderId, actorRequestId);
    const transaction = await db.startTransaction();
    let closed = false;
    try {
      const order = await document('orders', orderId, transaction);
      if (!order) throw stateConflict('STAFF_ORDER_NOT_FOUND', 'Order does not exist');
      const replay = await document('idempotency_records', transitionId, transaction);
      if (replay) {
        await transaction.rollback();
        closed = true;
        return replayResult(replay, order, identity, requestIdHash);
      }
      if ((Array.isArray(order.statusHistory) ? order.statusHistory : [])
        .some(item => item && item.eventId === transitionId)) {
        throw new Error('Staff advance history is missing its idempotency record');
      }
      const refundStatus = order.refundStatus || 'NONE';
      if (BLOCKING_REFUND_STATUSES.includes(refundStatus)) {
        throw stateConflict('STAFF_REFUND_BLOCKED', 'Refund state blocks fulfillment advancement');
      }
      if (order.version !== event.expectedVersion) {
        throw stateConflict('STAFF_VERSION_CONFLICT', 'Order changed; refresh and retry');
      }
      let to;
      try {
        to = nextStatus(order, 'advance');
      } catch (error) {
        if (error instanceof BusinessError && error.code === 'INVALID_ORDER_TRANSITION') {
          throw stateConflict('STAFF_ILLEGAL_TRANSITION', 'The order cannot advance from its current state');
        }
        throw error;
      }
      const at = now();
      const history = [...(Array.isArray(order.statusHistory) ? order.statusHistory : []), {
        from: order.status,
        to,
        at,
        source: 'staff-workbench',
        eventId: transitionId,
        actorHash: identity.actorHash,
        actorRole: identity.role,
        requestIdHash
      }];
      const dates = to === 'FINISHED' ? { finishedAt: at } : {};
      const update = {
        status: to,
        statusHistory: history,
        version: order.version + 1,
        updatedAt: at,
        ...dates
      };
      await transaction.collection('orders').doc(orderId).update({ data: update });
      const resultState = {
        status: update.status,
        refundStatus: order.refundStatus || 'NONE',
        fulfillmentPaused: Boolean(order.fulfillmentPaused),
        version: update.version,
        updatedAt: update.updatedAt
      };
      await transaction.collection('idempotency_records').doc(transitionId).set({ data: {
        domain: 'staff_order_advance',
        ownerHash: identity.actorHash,
        idempotencyKey: requestIdHash,
        requestHash: hash(JSON.stringify({ orderId, expectedVersion: event.expectedVersion })),
        status: 'COMPLETED',
        result: resultState,
        createdAt: at,
        updatedAt: at
      } });
      await transaction.collection('order_notifications').doc(transitionId).set({ data: {
        _openid: order._openid,
        orderId,
        transitionEventId: transitionId,
        eventType: 'ORDER_STATUS_CHANGED',
        from: order.status,
        to,
        adapterMode: order.notificationMode || 'test',
        deliveryStatus: 'TEST_RECORDED',
        createdAt: at
      } });
      await auditAdvance(transaction, orderId, transitionId, requestId, identity, at);
      await transaction.commit();
      closed = true;
      return {
        order: staffOrderDetail({ ...order, ...update }, fullAddress),
        idempotent: false
      };
    } catch (error) {
      if (!closed) await transaction.rollback();
      if (error && error.staffSecurityReason) {
        await recordSecurity(error.staffSecurityReason, event, openid, orderId);
        if (error.staffSecurityReason === 'STAFF_ORDER_NOT_FOUND') {
          throw fail('STAFF_ORDER_NOT_FOUND', 'Order does not exist');
        }
      }
      throw error;
    }
  }

  return {
    authorize,
    capabilities,
    orderAdvance,
    orderDetail,
    orderList
  };
}

module.exports = { BLOCKING_REFUND_STATUSES, createStaffService };
