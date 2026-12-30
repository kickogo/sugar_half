'use strict';

const { defaultPairings, normalizePairings } = require('./cart-pairings');

// 单独的配置文档，不递增订单核价所用的 primary 版本。
const ID = 'cart-pairings';

async function readPairings(source) {
  const { data } = await source.collection('store_configs').doc(ID).get();
  if (!data) return { version: 0, config: defaultPairings() };
  if (!Number.isSafeInteger(data.version) || data.version < 1) throw new Error('Invalid pairing version');
  return { version: data.version, config: normalizePairings(data.config) };
}

module.exports = { ID, readPairings };
