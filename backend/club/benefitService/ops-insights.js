'use strict';

const { rangeFor, summarize } = require('./insights-core');

// 分页读取完整记录后立即投影。数据库适配器暂不支持字段筛选或聚合。
const PAGE_SIZE = 500;
const MAX_PAGES = 64;

function orderFields({ paidAt, paymentMode, status, refundStatus, totalPriceCents, club, items }) {
  return {
    paidAt, paymentMode, status, refundStatus, totalPriceCents,
    club: club && {
      balanceUsedCents: club.balanceUsedCents, discountCents: club.discountCents, couponCents: club.couponCents
    },
    items: Array.isArray(items) && items.map(item => item && ({
      goodsId: item.goodsId, name: item.name, quantity: item.quantity, unitPriceCents: item.unitPriceCents
    }))
  };
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

async function readPeriod(source, command, range, table, field, project) {
  // 适配器只有 gt 和 lte，时间戳单位为整数毫秒。
  const filters = [{ [field]: command.gt(range.previousFrom - 1) }, { [field]: command.lte(range.to) }];
  if (table === 'orders') filters.push({ paymentMode: 'production' });
  const rows = [];
  const seen = new Set();
  let cursor;
  let nextId;
  for (let page = 0; page < MAX_PAGES; page++) {
    const where = filters.slice();
    if (cursor) where.push(command.or([
      { [field]: command.gt(cursor.at) },
      { [field]: cursor.at, _id: command.gt(cursor.id) }
    ]));
    const { data } = await source.collection(table).where(command.and(where))
      .orderBy(field, 'asc').orderBy('_id', 'asc').limit(PAGE_SIZE + 1).get();
    if (!Array.isArray(data) || data.length > PAGE_SIZE + 1 || (cursor && data[0]?._id !== nextId)) {
      fail('OPS_DATA_INVALID', '经营数据读取异常，请重试');
    }
    for (const row of data.slice(0, PAGE_SIZE)) {
      const at = row?.[field], id = row?._id;
      if (!Number.isSafeInteger(at) || at < range.previousFrom || at > range.to || (cursor && at < cursor.at) ||
          typeof id !== 'string' || !id || seen.has(id)) {
        fail('OPS_DATA_INVALID', '经营数据已变化，请刷新重试');
      }
      seen.add(id);
      rows.push(project(row));
      cursor = { at, id };
    }
    if (data.length <= PAGE_SIZE) return rows;
    nextId = data[PAGE_SIZE]?._id;
    if (typeof nextId !== 'string' || !nextId) fail('OPS_DATA_INVALID', '经营数据读取异常，请重试');
  }
  fail('OPS_REPORT_LIMIT', '经营数据量较大，请缩短统计周期后重试');
}

async function insights({ db, tx, command, event, now }) {
  const days = event.days;
  const range = rangeFor(days, now);
  // 独立只读请求避免把历史订单随事务每页重放，入口在读取前后均复核权限。
  const source = db || tx;
  try {
    const [orders, users] = await Promise.all([
      readPeriod(source, command, range, 'orders', 'paidAt', orderFields),
      readPeriod(source, command, range, 'users', 'createdAt', ({ createdAt }) => ({ createdAt }))
    ]);
    return summarize({ orders, users, days, now });
  } catch (error) {
    if (error.code === 'MINI_RPC_ERROR') fail('OPS_READ_FAILED', '未能读取完整经营数据，请重试或缩短统计周期');
    throw error;
  }
}

module.exports = { actions: { insights } };
