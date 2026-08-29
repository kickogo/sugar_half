'use strict';

const crypto = require('crypto');
const { AppError } = require('./errors');

function buildOutboxEvent(input) {
  if (!input || ![input.eventType, input.aggregateId, input.idempotencyKey].every(value => typeof value === 'string' && value.trim() === value && value.length > 0)) {
    throw new AppError('INVALID_ARGUMENT');
  }
  const createdAt = Number.isSafeInteger(input.createdAt) ? input.createdAt : Date.now();
  return Object.freeze({
    _id: crypto.createHash('sha256').update(`${input.eventType}:${input.aggregateId}:${input.idempotencyKey}`).digest('hex'),
    eventType: input.eventType, aggregateType: input.aggregateType || 'unknown', aggregateId: input.aggregateId,
    idempotencyKey: input.idempotencyKey, status: 'PENDING', attempts: 0,
    availableAt: createdAt, createdAt, updatedAt: createdAt
  });
}

async function enqueueOutboxEvent(store, input) {
  if (!store || typeof store.add !== 'function') throw new AppError('INVALID_ARGUMENT');
  const event = buildOutboxEvent(input);
  await store.add(event);
  return event;
}

module.exports = { buildOutboxEvent, enqueueOutboxEvent };
