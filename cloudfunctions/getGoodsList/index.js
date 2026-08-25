'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const { CatalogError, encodeCursor, normalizeGoods, parseQuery } = require('./core');

function createHandler(database) {
  return async event => {
    const startedAt = Date.now();
    try {
      const input = parseQuery(event);
      const queryCommand = database.command;
      const filters = [{ status: 1 }];
      if (input.category) filters.push({ category: input.category });
      if (input.keyword) {
        filters.push({
          searchText: database.RegExp({
            regexp: input.keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            options: 'i'
          })
        });
      }
      if (input.cursor) {
        filters.push(queryCommand.or([
          { buyCount: queryCommand.lt(input.cursor.buyCount) },
          { buyCount: input.cursor.buyCount, _id: queryCommand.gt(input.cursor.goodsId) }
        ]));
      }
      const result = await database.collection('goods')
        .where(filters.length === 1 ? filters[0] : queryCommand.and(filters))
        .orderBy('buyCount', 'desc')
        .orderBy('_id', 'asc')
        .limit(input.pageSize + 1)
        .get();
      const rows = result.data || [];
      const hasMore = rows.length > input.pageSize;
      const page = rows.slice(0, input.pageSize);
      const items = page.map(normalizeGoods);
      const nextCursor = hasMore && page.length ? encodeCursor(page[page.length - 1]) : null;
      console.log('[云函数] [getGoodsList] success', {
        count: items.length,
        durationMs: Date.now() - startedAt
      });
      return { success: true, data: { items, nextCursor, hasMore } };
    } catch (error) {
      const code = error instanceof CatalogError ? error.code : 'INTERNAL_ERROR';
      console.error('[云函数] [getGoodsList] failed', { code, durationMs: Date.now() - startedAt });
      return { success: false, code, errMsg: error instanceof CatalogError ? error.message : '商品加载失败，请稍后重试' };
    }
  };
}

exports.main = createHandler(db);
exports._test = { createHandler };
