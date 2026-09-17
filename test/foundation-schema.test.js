'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const SCHEMAS = [
  'goods', 'orders', 'payment_attempts', 'refunds', 'benefits', 'users', 'roles', 'score_ledgers', 'addresses',
  'account_deactivation_requests', 'idempotency_records', 'outbox', 'audit_events', 'security_events', 'public_config', 'scores_store', 'notices', 'licenses',
  'store_configs', 'admin_invites'
];

function readConfig(name) {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'config', name), 'utf8'));
}

function schemaIndex(collection, index) {
  assert.equal(typeof index.name, 'string', `${collection} index must use an explicit name`);
  assert.ok(Array.isArray(index.fields) && index.fields.length, `${collection}.${index.name} must declare ordered fields`);
  return {
    collection,
    name: index.name,
    fields: index.fields.map(field => ({ path: field.fieldPath, order: field.order })),
    ...(index.unique === true ? { unique: true } : {}),
    ...(index.sparse === true ? { sparse: true } : {})
  };
}

test('foundation schemas and manifests are valid JSON', () => {
  for (const name of SCHEMAS) {
    const schema = readConfig(`${name}.schema.json`);
    assert.equal(schema.collectionName, name);
  }
  const flags = readConfig('foundation.feature-flags.json');
  assert.equal(Object.values(flags).every(value => value === false), true);
  const indexes = readConfig('foundation.indexes.json');
  assert.equal(indexes.applyByDefault, false);
});

test('foundation index deployment manifest exactly matches schema contracts', () => {
  const manifest = readConfig('foundation.indexes.json');
  const expected = SCHEMAS.flatMap(collection => {
    const schema = readConfig(`${collection}.schema.json`);
    return (schema.indexes || []).map(index => schemaIndex(collection, index));
  });
  const key = index => `${index.collection}:${index.name}`;
  assert.equal(new Set(manifest.indexes.map(key)).size, manifest.indexes.length, 'manifest index names must be unique per collection');
  assert.deepEqual(
    [...manifest.indexes].sort((left, right) => key(left).localeCompare(key(right))),
    expected.sort((left, right) => key(left).localeCompare(key(right)))
  );
});

test('new authoritative money fields use cents names', () => {
  const orders = readConfig('orders.schema.json');
  const fields = new Map(orders.fields.map(field => [field.fieldPath, field]));
  for (const name of ['subtotalCents', 'discountCents', 'deliveryFeeCents', 'totalPriceCents']) {
    assert.equal(fields.get(name).type, 'number');
  }
  const refunds = readConfig('refunds.schema.json');
  assert.ok(refunds.fields.some(field => field.fieldPath === 'amountCents'));
  const payments = readConfig('payment_attempts.schema.json');
  assert.ok(payments.fields.some(field => field.fieldPath === 'amountCents'));
});
