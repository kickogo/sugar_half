'use strict';

const catalog = require('./scores_store_data.json').scores_store;

/**
 * Build a create-only seed plan for scores_store.
 *
 * Existing documents are deliberately left untouched because stock and
 * redeemCount are runtime-owned values. Applying the returned create list and
 * then rebuilding the plan is therefore a no-op.
 */
function buildScoresStoreSeedPlan(existingItems = []) {
  const existingIds = new Set(
    Array.isArray(existingItems)
      ? existingItems.map(item => item && item._id).filter(Boolean)
      : []
  );

  return {
    create: catalog
      .filter(item => !existingIds.has(item._id))
      .map(item => ({ ...item })),
    unchangedIds: catalog
      .filter(item => existingIds.has(item._id))
      .map(item => item._id)
  };
}

module.exports = {
  SCORES_STORE_CATALOG: Object.freeze(catalog.map(item => Object.freeze({ ...item }))),
  buildScoresStoreSeedPlan
};
