'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core');

test('benefit core normalizes legacy item and rejects invalid points', () => {
  assert.equal(core.normalizeItem({ _id: 'x', title: '券', requiredScores: 10, stock: 2, status: 1 }).requiredScores, 10);
  assert.equal(core.normalizeItem({ _id: 'x', title: '券', requiredScores: 1.2, stock: 2, status: 1 }), null);
});
test('benefit request ids and codes are deterministic enough and status expires lazily', () => {
  assert.equal(core.makeRequestId('short'), null);
  const id = 'wx-request-123456';
  assert.equal(core.makeRequestId(id), id);
  const code = core.makeBenefitCode('user', id, 1000);
  assert.match(code, /^TS/);
  assert.equal(core.effectiveStatus({ status: 'ACTIVE', expiresAt: 1000 }, 1000), 'EXPIRED');
});
test('admin adjustment validation requires bounded integer and reason', () => {
  assert.equal(core.validateAdjustment(10, '补偿'), true);
  assert.equal(core.validateAdjustment(0, '补偿'), false);
  assert.equal(core.validateAdjustment(10.5, '补偿'), false);
});
test('benefit cursors preserve descending timestamp and id ordering', () => {
  const cursor = core.encodeBenefitCursor({ _id: 'benefit-2', createdAt: 123 });
  assert.deepEqual(core.decodeBenefitCursor(cursor), { createdAt: 123, id: 'benefit-2' });
  assert.equal(core.decodeBenefitCursor('not-a-cursor'), null);
  assert.equal(core.pageSize(0), null);
  assert.equal(core.pageSize(20), 20);
});
