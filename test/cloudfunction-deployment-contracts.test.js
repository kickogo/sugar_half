'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const RUNTIME_FUNCTIONS = fs.readdirSync(path.join(ROOT, 'cloudfunctions'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && !entry.name.startsWith('_') && entry.name !== 'node_modules')
  .map(entry => entry.name);

function javascriptFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return ['node_modules', 'test'].includes(entry.name) ? [] : javascriptFiles(target);
    return entry.isFile() && entry.name.endsWith('.js') ? [target] : [];
  });
}

function resolveLocalModule(parentFile, request) {
  const target = path.resolve(path.dirname(parentFile), request);
  return [target, `${target}.js`, path.join(target, 'index.js')].find(candidate => fs.existsSync(candidate));
}

test('runtime cloud functions declare the SDK and package every local module they require', () => {
  assert.ok(RUNTIME_FUNCTIONS.length > 0);
  for (const functionName of RUNTIME_FUNCTIONS) {
    const functionRoot = path.join(ROOT, 'cloudfunctions', functionName);
    assert.ok(fs.existsSync(path.join(functionRoot, 'index.js')), functionName);
    const manifest = JSON.parse(fs.readFileSync(path.join(functionRoot, 'package.json'), 'utf8'));
    assert.match(manifest.dependencies && manifest.dependencies['wx-server-sdk'], /^~?2\./, `${functionName} must install wx-server-sdk in CloudBase`);

    for (const file of javascriptFiles(functionRoot)) {
      const source = fs.readFileSync(file, 'utf8');
      for (const match of source.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
        const resolved = resolveLocalModule(file, match[1]);
        assert.ok(resolved, `${path.relative(ROOT, file)} requires a missing local module: ${match[1]}`);
        const relative = path.relative(functionRoot, resolved);
        assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), `${functionName} cannot deploy a module outside its own function directory: ${match[1]}`);
      }
    }
  }
});

test('benefit list index matches its owner-scoped deterministic sort order', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'benefits.schema.json'), 'utf8'));
  const index = schema.indexes.find(candidate => candidate.name === 'owner_created_id');
  assert.ok(index, 'benefits must declare the compound index used by listBenefits');
  assert.deepEqual(index.fields, [
    { fieldPath: '_openid', order: 'asc' },
    { fieldPath: 'createdAt', order: 'desc' },
    { fieldPath: '_id', order: 'desc' }
  ]);

  const service = fs.readFileSync(path.join(ROOT, 'cloudfunctions', 'benefitService', 'index.js'), 'utf8');
  assert.match(service, /where\(criteria\)[\s\S]*?orderBy\('createdAt', 'desc'\)\.orderBy\('_id', 'desc'\)/);
});
