'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { inspectCloudFunctions } = require('../scripts/check-cloudfunction-dependencies');

function fixtureFunction(root, name, packageJson) {
  const directory = path.join(root, name);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'index.js'), "require('wx-server-sdk');\n", 'utf8');
  if (packageJson) fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify(packageJson), 'utf8');
}

test('dependency checker identifies the concrete function missing wx-server-sdk', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudfunctions-deps-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fixtureFunction(root, 'goodFunction', { name: 'goodFunction', dependencies: { 'wx-server-sdk': '~2.6.3' } });
  fixtureFunction(root, 'badFunction', { name: 'badFunction', dependencies: {} });
  const result = inspectCloudFunctions(root);
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors.map(error => [error.functionName, error.code]), [['badFunction', 'MISSING_WX_SERVER_SDK_DEPENDENCY']]);
});

test('repository SDK functions declare their own runtime dependency', () => {
  const result = inspectCloudFunctions(path.resolve(__dirname, '..', 'cloudfunctions'));
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.ok(result.checked.includes('orderService'));
  assert.ok(result.checked.includes('benefitService'));
});
