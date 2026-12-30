'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { Script } = require('node:vm');
const baseline = require('./build-postgres-functions');

function assemble() {
  const initial = baseline.assemble();
  // The catalog order entry already includes club pricing. Keep both layers.
  const result = new Map([...require('./build-club').assemble(), ...require('./build-catalog').assemble()]);
  const account = new Map(initial.get('mp_accountService'));
  const read = name => fs.readFileSync(path.join(__dirname, '../backend/account/candidate', name), 'utf8').replace(/\r\n/g, '\n');
  const source = read('index.js');
  assert.equal(source.split("require('wx-server-sdk')").length, 2);
  account.set('core.js', read('core.js'));
  account.set('index.js', source.replace("require('wx-server-sdk')", "require('./mini-sdk')") +
    '\nexports.main = cloud.protect(exports.main);\n');
  // No additional WeChat permissions. The account handler returns PHONE_AUTH_UNAVAILABLE
  // unless a separately reviewed phone capability is provided by the scoped runtime.
  result.set('mp_accountService', account);
  assert.equal(result.size, 10);
  for (const [id, files] of result) {
    const original = initial.get(id);
    assert.ok(original && id.startsWith('mp_'));
    for (const file of ['mini-cloud.js','mini-runtime.js','mini-sdk.js','mini-pg.js','package.json']) {
      assert.ok(original.has(file));
      assert.equal(files.get(file), original.get(file), id + '/' + file);
    }
    baseline.checkImports(id, files);
    for (const [file, code] of files) {
      assert.match(file, /^(?:package\.json|(?:[\w-]+\/)*[\w-]+\.js)$/);
      if (!file.endsWith('.js')) continue;
      new Script(code, { filename: id + '/' + file });
      if (file !== 'mini-sdk.js') assert.doesNotMatch(code, /require\(['"]wx-server-sdk['"]\)/);
    }
  }
  return result;
}

function stage(parent) {
  const bundles = assemble();
  fs.mkdirSync(parent, {recursive:true});
  const dir = fs.mkdtempSync(path.join(parent,'release-'));
  for (const [id, files] of bundles) for (const [name, source] of files) {
    const file = path.join(dir,id,name);
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.writeFileSync(file,source,{flag:'wx'});
  }
  return dir;
}

if (require.main === module) console.log(stage(path.resolve(__dirname,'../backend/postgres/build')));
module.exports = { assemble, stage };
