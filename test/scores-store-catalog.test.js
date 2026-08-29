'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const {
  SCORES_STORE_CATALOG,
  buildScoresStoreSeedPlan
} = require('../config/scoresStoreSeed');

const EXPECTED_REWARDS = [
  ['scores_001', '10元代金券', 300, '代金券_10_300积分.png'],
  ['scores_002', '20元代金券', 600, '代金券_20_600积分.png'],
  ['scores_003', '30元代金券', 900, '代金券_30_900积分.png'],
  ['scores_004', '50元代金券', 1200, '代金券_50_1200积分.png'],
  ['scores_005', '8寸蛋糕8.8折代金券', 1500, '8寸蛋糕8.8折代金券_1500积分.png'],
  ['scores_006', '8折代金券', 2000, '8折代金券_2000积分.png']
];

test('scores store catalog contains all six redeemable packaged rewards', () => {
  assert.equal(SCORES_STORE_CATALOG.length, EXPECTED_REWARDS.length);
  assert.equal(new Set(SCORES_STORE_CATALOG.map(item => item._id)).size, EXPECTED_REWARDS.length);

  EXPECTED_REWARDS.forEach(([id, title, requiredScores, fileName], index) => {
    const item = SCORES_STORE_CATALOG[index];
    assert.deepEqual(
      [item._id, item.title, item.requiredScores, path.basename(item.imageUrl)],
      [id, title, requiredScores, fileName]
    );
    assert.equal(item.status, 1);
    assert.equal(item.stock, 100);
    assert.equal(item.redeemCount, 0);
    assert.equal(
      fs.existsSync(path.join(ROOT, 'miniprogram', item.imageUrl)),
      true,
      `${item.imageUrl} must be packaged with the mini program`
    );
  });
});

test('scores store seed plan is create-only and idempotent', () => {
  const existing = [{
    _id: 'scores_001',
    title: '线上标题由运营维护',
    stock: 7,
    redeemCount: 93,
    status: 0
  }];
  const firstPlan = buildScoresStoreSeedPlan(existing);

  assert.deepEqual(firstPlan.unchangedIds, ['scores_001']);
  assert.deepEqual(firstPlan.create.map(item => item._id), [
    'scores_002', 'scores_003', 'scores_004', 'scores_005', 'scores_006'
  ]);
  assert.equal(existing[0].stock, 7, 'planning must not mutate live operational fields');

  const afterCreate = existing.concat(firstPlan.create);
  const repeatedPlan = buildScoresStoreSeedPlan(afterCreate);
  assert.deepEqual(repeatedPlan.create, []);
  assert.deepEqual(repeatedPlan.unchangedIds, EXPECTED_REWARDS.map(([id]) => id));
});
