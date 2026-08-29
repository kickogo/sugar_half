'use strict';

const crypto = require('crypto');

function hash(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 12);
}

function safeErrorCode(error, fallback = 'INTERNAL_ERROR') {
  return error && typeof error.code === 'string' && error.code.length <= 64 ? error.code : fallback;
}

function log(level, service, action, fields = {}) {
  const allowed = {};
  ['service', 'action', 'requestIdHash', 'requestHash', 'userHash', 'actorHash', 'resourceId', 'durationMs', 'errorCode'].forEach(key => {
    if (fields[key] !== undefined) allowed[key] = fields[key];
  });
  const writer = typeof console[level] === 'function' ? console[level] : console.log;
  writer(`[cloud:${service}]`, { service, action: typeof action === 'string' ? action : 'unknown', ...allowed });
  return allowed;
}

module.exports = { hash, safeErrorCode, log };
