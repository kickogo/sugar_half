'use strict';

const { STORAGE_KEYS } = require('../constants/storage-keys');

function readOrderMode(client = typeof wx === 'undefined' ? null : wx) {
  if (!client || typeof client.getStorageSync !== 'function') return 'pickup';
  try {
    return client.getStorageSync(STORAGE_KEYS.ORDER_MODE) === 'delivery' ? 'delivery' : 'pickup';
  } catch (error) {
    return 'pickup';
  }
}

function writeOrderMode(mode, client = typeof wx === 'undefined' ? null : wx) {
  if (mode !== 'pickup' && mode !== 'delivery') return false;
  if (!client || typeof client.setStorageSync !== 'function') return false;
  try {
    client.setStorageSync(STORAGE_KEYS.ORDER_MODE, mode);
    return true;
  } catch (error) {
    return false;
  }
}

module.exports = { readOrderMode, writeOrderMode };
