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

test('enhanced profile client accepts optional fields and forwards only declared updates', async () => {
  const profile = {
    nickName: '用户', avatarUrl: '', gender: 'female', birthday: '2024-02-29',
    birthdayCalendar: 'solar', region: '江苏省', recommendations: false, phoneMasked: '+86 138****8000',
    memberStatus: 'NONE', scores: 0
  };
  const client = clientWithResult(request => {
    assert.deepEqual(request, {
      name: 'mp_accountService',
      data: {
        action: 'updateProfile', gender: 'female', birthday: '2024-02-29',
        birthdayCalendar: 'solar', region: '江苏省', recommendations: false
      }
    });
    return { success: true, data: { profile } };
  });
  const response = await account.updateProfile({
    gender: 'female', birthday: '2024-02-29', birthdayCalendar: 'solar',
    region: '江苏省', recommendations: false, phoneNumber: '13800138000'
  }, { client });
  assert.equal(response.phoneMasked, '+86 138****8000');
  assert.equal(Object.hasOwn(response, 'phoneNumber'), false);
});

test('account client sends only WeChat one-time phone authorization codes and returns masked numbers', async () => {
  const profile = {
    nickName: '糖糖', avatarUrl: '', memberStatus: 'NONE', scores: 0, phoneMasked: '138****8000'
  };
  const response = await account.bindPhone('one-time-code', {
    client: clientWithResult(request => {
      assert.deepEqual(request, {
        name: 'mp_accountService', data: { action: 'bindPhone', code: 'one-time-code' }
      });
      return { success: true, data: { profile } };
    })
  });
  assert.equal(response.phoneMasked, '138****8000');
  await assert.rejects(account.bindPhone('  '), error => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(
    account.bindPhone('code', {
      client: clientWithResult({ success: false, code: 'PHONE_AUTH_INVALID', errMsg: 'provider details' })
    }),
    error => error.code === 'PHONE_AUTH_INVALID' && error.message === account.MESSAGES.PHONE_AUTH_INVALID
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
