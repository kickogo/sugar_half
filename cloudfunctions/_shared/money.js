'use strict';

const { AppError } = require('./errors');

function assertCents(value, fieldName = 'amountCents', options = {}) {
  const allowNegative = options.allowNegative === true;
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0)) {
    throw new AppError('INVALID_ARGUMENT', `${fieldName} must be a safe integer in cents`);
  }
  return value;
}

function yuanToCents(value, fieldName = 'legacyAmount') {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new AppError('INVALID_ARGUMENT', `${fieldName} is not a finite yuan amount`);
  }
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  if (!Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > 1e-7) {
    throw new AppError('INVALID_ARGUMENT', `${fieldName} cannot be converted losslessly to cents`);
  }
  return rounded;
}

function readCents(record, centsField, legacyYuanField, fallback = 0) {
  if (record && record[centsField] !== undefined) return assertCents(record[centsField], centsField);
  if (record && record[legacyYuanField] !== undefined) return yuanToCents(record[legacyYuanField], legacyYuanField);
  return assertCents(fallback, centsField);
}

module.exports = { assertCents, yuanToCents, readCents };
