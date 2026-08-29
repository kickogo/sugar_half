'use strict';

const crypto = require('crypto');
const { AppError } = require('./errors');

function requireSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 16) throw new AppError('CONFIG_DISABLED');
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function encodeCursor(sortKeys, secret) {
  requireSecret(secret);
  try {
    if (!sortKeys || typeof sortKeys !== 'object' || Array.isArray(sortKeys) || typeof sortKeys._id !== 'string' || !sortKeys._id) {
      throw new Error('invalid');
    }
    const payload = Buffer.from(JSON.stringify(sortKeys), 'utf8').toString('base64url');
    return `${payload}.${sign(payload, secret)}`;
  } catch (_) {
    throw new AppError('INVALID_CURSOR');
  }
}

function decodeCursor(value, secret, requiredKeys = ['_id']) {
  try {
    requireSecret(secret);
    if (typeof value !== 'string') throw new Error('invalid');
    const parts = value.split('.');
    if (parts.length !== 2) throw new Error('invalid');
    const expected = Buffer.from(sign(parts[0], secret));
    const actual = Buffer.from(parts[1]);
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) throw new Error('invalid');
    const parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid');
    if (typeof parsed._id !== 'string' || !parsed._id) throw new Error('invalid');
    for (const key of requiredKeys) {
      if (!Object.prototype.hasOwnProperty.call(parsed, key) || parsed[key] === null || parsed[key] === '') throw new Error('invalid');
    }
    return parsed;
  } catch (error) {
    if (error instanceof AppError && error.code === 'CONFIG_DISABLED') throw error;
    throw new AppError('INVALID_CURSOR');
  }
}

module.exports = { encodeCursor, decodeCursor };
