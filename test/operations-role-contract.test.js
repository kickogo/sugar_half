'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

test('runtime role contracts expose customer, admin and super_admin', () => {
  const { ROLES } = require('../cloudfunctions/_shared/identity');
  const schema = JSON.parse(read('config/roles.schema.json'));
  const roleField = schema.fields.find(field => field.fieldPath === 'role');
  assert.deepEqual(ROLES, ['customer', 'admin', 'super_admin']);
  assert.deepEqual(roleField.enum, ['customer', 'admin', 'super_admin']);
  assert.doesNotMatch(read('config/foundation.interface.ts'), /'staff'/);
  assert.doesNotMatch(read('config/user.interface.ts'), /'staff'/);
  assert.doesNotMatch(read('config/order.interface.ts'), /'staff'/);
});

test('benefit mutations require exactly one protected administrator role', async () => {
  const { createFakeCloud, requireWithCloud } = require('./support/fakeCloud');
  for (const [roles, allowed] of [
    [[], false], [['customer'], false], [['staff'], false],
    [['admin', 'super_admin'], false], [['admin'], true], [['super_admin'], true]
  ]) {
    const cloud = createFakeCloud({
      roles: roles.map((role, i) => ({ _id: String(i), _openid: 'user-a', role })),
      users: [{ _id: 'u', _openid: 'user-a', isAdmin: true, scores: 5 }],
      scores_log: []
    });
    const service = requireWithCloud(path.join(root, 'cloudfunctions/benefitService/index.js'), cloud);
    const result = await service.main({ action: 'adjust', targetOpenid: 'user-a', delta: 1, reason: '测试调整' });
    assert.equal(result.success, allowed, roles.join(','));
    if (!allowed) assert.equal(result.code, 'FORBIDDEN');
    assert.equal(cloud._database.dump('users')[0].scores, allowed ? 6 : 5);
  }
});
