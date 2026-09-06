'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const spec = require('../miniprogram/utils/goods-spec');

function config() {
  return {
    size: [{ name: 'small', priceDeltaCents: 100 }], filling: ['berry'], card: ['none'], candle: ['none'],
    mention: ['none'], packaging: [{ name: 'box', priceDeltaCents: 200 }], cream: [{ name: 'extra', priceDeltaCents: 300 }]
  };
}

test('shared goods spec chooses all seven defaults and prices only allowed groups', () => {
  const normalized = spec.normalizeSpecOptions(config());
  const selected = spec.defaultSpec(normalized);
  assert.equal(Object.keys(selected).length, 7);
  assert.equal(spec.isSelectableSpec(selected, normalized), true);
  assert.equal(spec.calculatePriceCents(1000, selected, normalized), 1600);
});
test('shared goods spec rejects partial, extra and malformed selections safely', () => {
  const normalized = spec.normalizeSpecOptions(config());
  const selected = spec.defaultSpec(normalized);
  assert.equal(spec.isSelectableSpec({ size: 'small' }, normalized), false);
  assert.equal(spec.isSameSpec(selected, { ...selected, extra: 'x' }), false);
  const malformed = spec.normalizeSpecOptions({ ...config(), size: ['small'] });
  assert.deepEqual(malformed.size, []);
  assert.deepEqual(spec.normalizeSpecOptions({ ...config(), extra: ['x'] }).size, []);
  assert.deepEqual(spec.normalizeSpecOptions({ ...config(), filling: [{ name: 'berry', priceDeltaCents: 999 }] }).filling, []);
  assert.deepEqual(spec.normalizeSpecOptions({ ...config(), filling: ['berry', 'berry'] }).filling, []);
  assert.equal(spec.calculatePriceCents(1000, spec.defaultSpec(malformed), malformed), null);
  assert.equal(spec.formatMoney(NaN), '--');
});
