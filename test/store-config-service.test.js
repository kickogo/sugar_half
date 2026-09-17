'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createFakeCloud } = require('./support/fakeCloud');
const { createService } = require('../cloudfunctions/storeConfigService/service');

function input(overrides = {}) { return { name: '甜序木渎店', address: '苏州市吴中区木渎镇测试路1号', phone: '13800138000', businessHours: { open: '09:00', close: '21:00' }, coordinates: { latitude: 31.2, longitude: 120.5 }, pickupEnabled: true, deliveryEnabled: true, minAdvanceHours: 24, deliveryRadiusMeters: 30000, deliveryRateCentsPerStartedKm: 300, ...overrides }; }
function setup(openid = 'admin-a') {
  const cloud = createFakeCloud({ roles: [{ _id: 'role-a', _openid: 'admin-a', role: 'admin', source: 'bootstrap', version: 1, createdAt: 1, updatedAt: 1 }], store_configs: [], audit_events: [] });
  return { cloud, handle: createService({ db: cloud._database, getOpenId: () => openid, now: () => 100 }) };
}
test('store config defaults safely and only administrators can read protected settings', async () => {
  const admin = setup(); const result = await admin.handle({ action: 'getAdmin' });
  assert.equal(result.data.config.version, 0); assert.equal(result.data.config.pickupEnabled, true);
  const visitor = setup('visitor'); assert.equal((await visitor.handle({ action: 'getAdmin' })).code, 'FORBIDDEN');
});

test('store config rejects forged identity and unknown write fields', async () => {
  const { handle } = setup();
  assert.equal((await handle({ action: 'getAdmin', openid: 'forged' })).code, 'FORBIDDEN_FIELD');
  assert.equal((await handle({ action: 'getPublic', unexpected: true })).code, 'INVALID_ARGUMENT');
});
test('store config update uses CAS and writes audit in the same transaction', async () => {
  const { cloud, handle } = setup(); const saved = await handle({ action: 'update', expectedVersion: 0, config: input() });
  assert.equal(saved.data.config.version, 1); assert.equal(cloud._database.dump('audit_events').length, 1);
  assert.equal('updatedByHash' in saved.data.config, false);
  assert.match(cloud._database.dump('store_configs')[0].updatedByHash, /^[a-f0-9]{64}$/);
  assert.equal((await handle({ action: 'update', expectedVersion: 0, config: input({ name: '旧页面' }) })).code, 'STORE_CONFIG_CONFLICT');
  assert.equal(cloud._database.dump('store_configs')[0].name, '甜序木渎店');
});
test('store config rejects delivery without coordinates and disabling every method', async () => {
  const { handle } = setup();
  assert.equal((await handle({ action: 'update', expectedVersion: 0, config: input({ coordinates: null }) })).code, 'INVALID_ARGUMENT');
  assert.equal((await handle({ action: 'update', expectedVersion: 0, config: input({ pickupEnabled: false, deliveryEnabled: false }) })).code, 'INVALID_ARGUMENT');
  assert.equal((await handle({ action: 'update', expectedVersion: 0, config: input({ businessHours: { open: '09:30', close: '10:00' } }) })).code, 'INVALID_ARGUMENT');
  assert.equal((await handle({ action: 'update', expectedVersion: 0, config: input({ unexpected: true }) })).code, 'INVALID_ARGUMENT');
});
