'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('runtime role contracts expose only customer and admin', () => {
  const { ROLES } = require('../cloudfunctions/_shared/identity');
  const schema = JSON.parse(read('config/roles.schema.json'));
  const roleField = schema.fields.find(field => field.fieldPath === 'role');
  assert.deepEqual(ROLES, ['customer', 'admin']);
  assert.deepEqual(roleField.enum, ['customer', 'admin']);
  assert.doesNotMatch(read('config/foundation.interface.ts'), /'staff'/);
  assert.doesNotMatch(read('config/user.interface.ts'), /'staff'/);
  assert.doesNotMatch(read('config/order.interface.ts'), /'staff'/);
});

test('benefit mutations authorize through the protected roles collection', () => {
  const source = read('cloudfunctions/benefitService/index.js');
  assert.match(source, /collection\('roles'\)/);
  assert.match(source, /rows\.length === 1 && rows\[0\]\.role === 'admin'/);
  assert.doesNotMatch(source, /operator\.role|user\.isAdmin|role !== 'staff'/);
});
