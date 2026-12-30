'use strict';

const { CatalogAdminError } = require('./core');
const { normalizePairings } = require('./cart-pairings');
const { ID, readPairings } = require('./pairing-config');

const conflict = () => new CatalogAdminError('VERSION_CONFLICT', '购物车推荐已更新，请刷新后再试');

async function productsFor(source, command, rules) {
  const ids = [...new Set(rules.map(row => row.goodsId))];
  if (!ids.length) return new Map();
  const { data } = await source.collection('goods').where({ _id: command.in(ids) }).limit(ids.length).get();
  return new Map(data.filter(row => row.status === 1 && !row.archived).map(row => [row._id, row.name]));
}

async function getPairings(database) {
  const settings = await readPairings(database);
  const names = await productsFor(database, database.command, settings.config.rules);
  return { ...settings, names: Object.fromEntries(names) };
}

async function savePairings({ database, inTransaction, authorize, openid, event, now }) {
  const { expectedVersion } = event;
  let config;
  try { config = normalizePairings(event.config); }
  catch (_) { throw new CatalogAdminError('INVALID_ARGUMENT', '请检查购物车推荐规则和数量'); }
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || !Number.isSafeInteger(expectedVersion + 1)) {
    throw new CatalogAdminError('INVALID_ARGUMENT', '推荐版本无效');
  }
  try {
    return await inTransaction(async tx => {
      await authorize(openid, tx);
      const current = await readPairings(tx);
      if (current.version !== expectedVersion) throw conflict();
      const names = await productsFor(tx, database.command, config.rules);
      // 允许保留或删除原有的下架商品规则，避免它阻碍商家关闭推荐。
      for (const { goodsId, category } of config.rules) {
        if (!names.has(goodsId) && !current.config.rules.some(row => row.goodsId === goodsId && row.category === category)) {
          throw new CatalogAdminError('GOODS_NOT_FOUND', '只能添加已上架的推荐商品');
        }
      }
      const table = tx.collection('store_configs');
      const version = expectedVersion + 1;
      const data = { version, config, updatedAt: now() };
      if (expectedVersion === 0) await table.add({ data: { _id: ID, ...data, createdAt: data.updatedAt } });
      else {
        const { stats } = await table.where({ _id: ID, version: expectedVersion }).update({ data });
        if (stats.updated !== 1) throw conflict();
      }
      return { version, config, names: Object.fromEntries(names) };
    });
  } catch (error) {
    if (error instanceof CatalogAdminError) throw error;
    // PG 事务重放检测到并发写入时也需要提示重新加载，绝不重试写入。
    if ((await readPairings(database)).version !== expectedVersion) throw conflict();
    throw error;
  }
}

module.exports = { getPairings, savePairings };
