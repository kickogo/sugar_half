'use strict';

const crypto = require('crypto');
const { AppError } = require('./errors');

function digest(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function buildAuditEvent(input) {
  if (!input || ![input.action, input.resourceType, input.resourceId].every(value => typeof value === 'string' && value.trim() === value && value.length > 0)) {
    throw new AppError('INVALID_ARGUMENT');
  }
  const createdAt = Number.isSafeInteger(input.createdAt) ? input.createdAt : Date.now();
  return Object.freeze({
    _id: input.eventId || digest(`${input.action}:${input.resourceType}:${input.resourceId}:${createdAt}`),
    actorHash: digest(input.actorOpenid), action: input.action,
    resourceType: input.resourceType, resourceId: input.resourceId,
    resultCode: input.resultCode || 'SUCCESS', createdAt
  });
}

async function appendAuditEvent(store, input) {
  if (!store || typeof store.add !== 'function') throw new AppError('INVALID_ARGUMENT');
  const event = buildAuditEvent(input);
  await store.add(event);
  return event;
}

module.exports = { appendAuditEvent, buildAuditEvent, digest };
