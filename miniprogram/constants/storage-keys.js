'use strict';

const STORAGE_KEYS = Object.freeze({
  ORDER_MODE: 'orderMode'
});

const CLEARABLE_STORAGE_KEYS = Object.freeze([
  STORAGE_KEYS.ORDER_MODE
]);

function removeStorage(runtime, key) {
  return new Promise(resolve => {
    runtime.removeStorage({
      key,
      success: () => resolve({ key, success: true }),
      fail: () => resolve({ key, success: false })
    });
  });
}

async function clearProjectStorage(runtime = wx) {
  if (!runtime || typeof runtime.removeStorage !== 'function') {
    return { cleared: [], failed: [...CLEARABLE_STORAGE_KEYS] };
  }
  const results = await Promise.all(CLEARABLE_STORAGE_KEYS.map(key => removeStorage(runtime, key)));
  return {
    cleared: results.filter(result => result.success).map(result => result.key),
    failed: results.filter(result => !result.success).map(result => result.key)
  };
}

module.exports = { CLEARABLE_STORAGE_KEYS, STORAGE_KEYS, clearProjectStorage };
