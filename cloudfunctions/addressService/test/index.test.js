'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { createFakeCloud, requireWithCloud } = require('../../../test/support/fakeCloud');

const servicePath = path.resolve(__dirname, '../index.js');

function validAddress(suffix = '') {
  return {
    name: `张三${suffix}`,
    phone: '13800138000',
    province: '江苏省',
    city: '苏州市',
    district: '吴中区',
    street: '木渎镇',
    detail: `花样城 101${suffix}`
  };
}

function fixture(initial = [], openid = 'owner-a') {
  const cloud = createFakeCloud({ addresses: initial }, { openid });
  return { cloud, service: requireWithCloud(servicePath, cloud) };
}

test('validates input and makes the first address default', async () => {
  const { cloud, service } = fixture();
  const invalid = await service.main({ action: 'create', address: { ...validAddress(), phone: '123' } });
  assert.equal(invalid.success, false);
  assert.equal(invalid.code, 'INVALID_PHONE');
  assert.equal(cloud._database.dump('addresses').length, 0);

  const missingDistrict = await service.main({
    action: 'create', address: { ...validAddress(), district: '' }
  });
  assert.equal(missingDistrict.success, false);
  assert.equal(missingDistrict.code, 'INVALID_ARGUMENT');

  const overlongName = await service.main({
    action: 'create', address: { ...validAddress(), name: '收'.repeat(41) }
  });
  assert.equal(overlongName.success, false);
  assert.equal(overlongName.code, 'INVALID_ARGUMENT');

  const created = await service.main({ action: 'create', address: validAddress() });
  assert.equal(created.success, true);
  assert.equal(created.data.address.isDefault, true);
  assert.equal(created.data.address.version, 1);
  assert.equal(created.data.address._openid, undefined);
});

test('CRUD, default switching and optimistic versions preserve one default', async () => {
  const { cloud, service } = fixture();
  const first = (await service.main({ action: 'create', address: validAddress('一') })).data.address;
  const second = (await service.main({ action: 'create', address: validAddress('二') })).data.address;

  const switched = await service.main({
    action: 'setDefault', addressId: second.addressId, expectedVersion: second.version
  });
  assert.equal(switched.success, true);
  assert.equal(switched.data.address.isDefault, true);
  const listed = await service.main({ action: 'list' });
  assert.equal(listed.data.addresses.filter(item => item.isDefault).length, 1);
  assert.equal(listed.data.addresses[0].addressId, second.addressId);

  const stale = await service.main({
    action: 'update', addressId: first.addressId, expectedVersion: first.version,
    address: validAddress('更新')
  });
  assert.equal(stale.success, false);
  assert.equal(stale.code, 'VERSION_CONFLICT');

  const removed = await service.main({
    action: 'remove', addressId: second.addressId, expectedVersion: switched.data.address.version
  });
  assert.equal(removed.success, true);
  assert.equal(removed.data.defaultAddress.addressId, first.addressId);
  assert.equal(cloud._database.dump('addresses').filter(item => item.isDefault).length, 1);
});

test('enforces owner isolation and the ten-address limit', async () => {
  const foreign = {
    _id: 'foreign-address', _openid: 'owner-b', ...validAddress('外部'),
    isDefault: true, version: 1, createdAt: 1, updatedAt: 1
  };
  const initial = Array.from({ length: 10 }, (_, index) => ({
    _id: `address-${index}`, _openid: 'owner-a', ...validAddress(String(index)),
    isDefault: index === 0, version: 1, createdAt: index + 1, updatedAt: index + 1
  })).concat(foreign);
  const { service } = fixture(initial);

  const list = await service.main({ action: 'list' });
  assert.equal(list.data.addresses.length, 10);
  assert.equal(list.data.addresses.some(item => item.addressId === foreign._id), false);
  const getForeign = await service.main({ action: 'get', addressId: foreign._id });
  assert.equal(getForeign.success, false);
  assert.equal(getForeign.code, 'ADDRESS_NOT_FOUND');
  const updateForeign = await service.main({
    action: 'update', addressId: foreign._id, expectedVersion: 1, address: validAddress('越权')
  });
  assert.equal(updateForeign.success, false);
  assert.equal(updateForeign.code, 'ADDRESS_NOT_FOUND');
  const removeForeign = await service.main({
    action: 'remove', addressId: foreign._id, expectedVersion: 1
  });
  assert.equal(removeForeign.success, false);
  assert.equal(removeForeign.code, 'ADDRESS_NOT_FOUND');
  const defaultForeign = await service.main({
    action: 'setDefault', addressId: foreign._id, expectedVersion: 1
  });
  assert.equal(defaultForeign.success, false);
  assert.equal(defaultForeign.code, 'ADDRESS_NOT_FOUND');
  const overLimit = await service.main({ action: 'create', address: validAddress('超限') });
  assert.equal(overLimit.success, false);
  assert.equal(overLimit.code, 'ADDRESS_LIMIT_EXCEEDED');
});

test('concurrent default changes finish with exactly one default', async () => {
  const initial = Array.from({ length: 3 }, (_, index) => ({
    _id: `address-${index}`, _openid: 'owner-a', ...validAddress(String(index)),
    isDefault: index === 0, version: 1, createdAt: index + 1, updatedAt: index + 1
  }));
  const { cloud, service } = fixture(initial);
  const results = await Promise.all([
    service.main({ action: 'setDefault', addressId: 'address-1', expectedVersion: 1 }),
    service.main({ action: 'setDefault', addressId: 'address-2', expectedVersion: 1 })
  ]);
  assert.equal(results.every(result => result.success), true);
  const defaults = cloud._database.dump('addresses').filter(item => item.isDefault);
  assert.equal(defaults.length, 1);
  assert.equal(defaults[0]._id, 'address-2');
});
