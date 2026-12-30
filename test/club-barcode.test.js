'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { barcodeRuns } = require('../miniprogram/utils/club-barcode');

test('barcodeRuns renders a 12-digit Code 128 C barcode inside its quiet zones', () => {
  const runs = barcodeRuns('123456789012');

  assert.ok(runs.length > 0);
  assert.deepEqual(runs, barcodeRuns('123456789012'));
  assert.equal(runs[0].left, (10 / 121) * 100);
  assert.ok(runs.every((run) => run.width > 0));
  assert.ok(runs.every((run) => run.left >= 0 && run.left + run.width <= 100));
  assert.ok(runs.at(-1).left + runs.at(-1).width <= (111 / 121) * 100);
});

test('barcodeRuns preserves leading zeroes in the encoded token', () => {
  const withLeadingZero = barcodeRuns('001234567890');
  const withoutLeadingZero = barcodeRuns('101234567890');

  assert.ok(withLeadingZero.length > 0);
  assert.notDeepEqual(withLeadingZero, withoutLeadingZero);
});

test('barcodeRuns rejects non-string, malformed, and non-ASCII digit tokens', () => {
  for (const token of [undefined, null, 123456789012, '', '12345678901', '1234567890123', '1234 6789012', '１２３４５６７８９０１２']) {
    assert.deepEqual(barcodeRuns(token), []);
  }
});
