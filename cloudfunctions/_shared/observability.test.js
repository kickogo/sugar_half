'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { hash, safeErrorCode, log } = require('./observability');

test('logs only safe hashed fields', () => {
  const original = console.log;
  let captured;
  console.log = (...args) => { captured = args; };
  try {
    const result = log('log', 'orders', 'create', { userHash: hash('openid'), event: { openid: 'openid', phone: '13800000000' } });
    assert.equal(result.event, undefined);
    assert.equal(JSON.stringify(captured).includes('13800000000'), false);
  } finally { console.log = original; }
});

test('error code is bounded and stable', () => {
  assert.equal(safeErrorCode({ code: 'INVALID_ARGUMENT' }), 'INVALID_ARGUMENT');
  assert.equal(safeErrorCode({ code: 'x'.repeat(65) }), 'INTERNAL_ERROR');
  assert.equal(safeErrorCode(new Error('secret')), 'INTERNAL_ERROR');
});
