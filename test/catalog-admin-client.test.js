'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const servicePath = path.resolve(__dirname, '../miniprogram/services/catalog-admin.js');

function loadService(callFunction) {
  global.wx = { cloud: { callFunction } };
  delete require.cache[servicePath];
  return require(servicePath);
}

test('catalog admin client does not expose transport details to the administrator UI', async () => {
  const service = loadService(() => Promise.reject(new Error('provider secret and internal host')));
  await assert.rejects(
    service.list(),
    error => error.code === 'SERVICE_ERROR' && !error.message.includes('provider secret') && !error.message.includes('internal host')
  );
});

test.after(() => {
  delete global.wx;
  delete require.cache[servicePath];
});
