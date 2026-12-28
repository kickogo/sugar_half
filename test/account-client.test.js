'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const account = require('../miniprogram/services/account');
const { CLEARABLE_STORAGE_KEYS, STORAGE_KEYS, clearProjectStorage } = require('../miniprogram/constants/storage-keys');

function clientWithResult(result) {
  return { cloud: { callFunction: async request => ({ result: typeof result === 'function' ? result(request) : result }) } };
}

test('account client sends only action payloads and validates profile projection', async () => {
  const client = clientWithResult(request => {
    assert.deepEqual(request, { name: 'mp_accountService', data: { action: 'getProfile' } });
    return { success: true, data: { profile: { nickName: '用户', avatarUrl: '', memberStatus: 'NONE', scores: 0 } } };
  });
  assert.equal((await account.getProfile({ client })).nickName, '用户');
  await assert.rejects(
    account.getProfile({ client: clientWithResult({ success: true, data: { profile: { nickName: '用户' } } }) }),
    error => error.code === 'RESPONSE_INVALID'
  );
});

test('account client maps server and transport failures to stable local errors', async () => {
  await assert.rejects(
    account.getProfile({ client: clientWithResult({ success: false, code: 'FORBIDDEN_FIELD', errMsg: 'untrusted' }) }),
    error => error.code === 'FORBIDDEN_FIELD' && error.message === account.MESSAGES.FORBIDDEN_FIELD
  );
  await assert.rejects(
    account.getProfile({ client: { cloud: { callFunction: async () => { throw new Error('network details'); } } } }),
    error => error.code === 'INTERNAL_ERROR' && error.message === account.MESSAGES.INTERNAL_ERROR
  );
});

test('storage clearing iterates the explicit project whitelist and never clears all storage', async () => {
  const removed = [];
  const runtime = {
    clearStorage() { throw new Error('must not be called'); },
    removeStorage({ key, success }) { removed.push(key); success(); }
  };
  const result = await clearProjectStorage(runtime);
  assert.deepEqual(CLEARABLE_STORAGE_KEYS, [STORAGE_KEYS.ORDER_MODE]);
  assert.deepEqual(removed, [STORAGE_KEYS.ORDER_MODE]);
  assert.deepEqual(result, { cleared: [STORAGE_KEYS.ORDER_MODE], failed: [] });
});
