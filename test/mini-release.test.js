'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { stage } = require('../scripts/build-mini-release');

test('release keeps both order extensions and scopes profile updates to the caller via RPC', async t => {
  const dir = stage(os.tmpdir());
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  for (const file of ['layers.js','club-common.js']) assert.ok(fs.existsSync(path.join(dir,'mp_orderService',file)));
  const base = path.join(dir,'mp_accountService');
  fs.mkdirSync(path.join(base,'node_modules'));
  fs.writeFileSync(path.join(base,'node_modules/wx-server-sdk.js'),
    'exports.init=()=>{}; exports.getWXContext=()=>exports.identity;');
  const sdk = require(path.join(base,'node_modules/wx-server-sdk'));
  const policy = require(path.join(base,'mini-cloud'));
  const operations = [];
  require(path.join(base,'mini-pg')).transport = env => async batch => {
    assert.equal(env,policy.env);
    const [op] = batch.ops;
    operations.push(op);
    assert.equal(op.table,'mp_users');
    return op.action === 'get' ? [[{_id:'row', _openid:'owner', scores:10}]] : [1];
  };
  const {main} = require(path.join(base,'index'));
  await assert.rejects(main({action:'getProfile'}), /identity/);
  sdk.identity = {ENV:policy.env,APPID:policy.appId,OPENID:'owner'};
  const result = await main({action:'updateProfile', gender:'female',birthday:'2000-02-01'});
  assert.equal(result.data.profile.gender,'female');
  assert.equal(result.data.profile.scores,10);
  assert.deepEqual(operations[1].where,['and',[['eq','_id','row'],['eq','_openid','owner']]]);
  assert.equal((await main({action:'bindPhone',code:'offline'})).code,'PHONE_AUTH_UNAVAILABLE');
  assert.equal((await main({action:'updateProfile',scores:99})).success,false);
  assert.equal(operations.length,2);
});
