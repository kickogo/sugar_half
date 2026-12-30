'use strict';

const { createHash } = require('node:crypto');
const { CATALOG } = require('./catalog');
const { fail } = require('./club-pricing');

const count = n => Number.isSafeInteger(n) && n >= 0;
const matches = (row, item) => row && item && row.clubVersion === 1 &&
  count(row.stock) && count(row.redeemCount) && row.redeemCount < Number.MAX_SAFE_INTEGER &&
  [0, 1].includes(row.status) &&
  ['requiredScores','kind','faceValue','minSpendCents','title'].every(key => row[key] === item[key]);

function inventory(row, now) {
  const item = row && CATALOG.find(entry => entry._id === row._id);
  if (!matches(row, item) || row.status !== 1 ||
      (row.expireTime != null && (!Number.isSafeInteger(row.expireTime) || row.expireTime <= now))) return null;
  return { ...item, stock: row.stock, expireTime: row.expireTime ?? null };
}

function view(item, row) {
  if (row && (!matches(row, item) || !count(row.opsRevision ?? 0))) {
    fail('OPS_DATA_INVALID', '积分商品资料与目录不一致，请核对库存');
  }
  const { _id:id, title, requiredScores } = item;
  const { stock = 0, status = 0, redeemCount = 0 } = row || {};
  // 顾客兑换也会改变版本，避免旧表单覆盖刚扣除的库存。
  const version = createHash('sha256').update(JSON.stringify([
    id, Boolean(row), stock, status, redeemCount, row?.opsRevision, row?.updatedAt, row?.expireTime
  ])).digest('hex');
  return { id, title, requiredScores, stock, status, redeemCount, version, configured:Boolean(row) };
}

async function stock({ tx, command }) {
  const { data } = await tx.collection('scores_store').where({ _id:command.in(CATALOG.map(item => item._id)) })
    .orderBy('_id','asc').limit(CATALOG.length).get();
  return { items: CATALOG.map(item => view(item, data.find(row => row._id === item._id))) };
}

async function saveStock({ tx, event, now }) {
  const { id, stock, status, version } = event;
  const item = CATALOG.find(entry => entry._id === id);
  if (!item || !count(stock) || ![0, 1].includes(status)) fail('OPS_INVALID', '请检查商品、库存和上下架状态');
  const table = tx.collection('scores_store');
  const { data:row } = await table.doc(id).get();
  if (version !== view(item, row).version) fail('OPS_CONFLICT', '库存已变化，请刷新后重试');
  if (!row) {
    await table.add({data:{...item, stock, status, redeemCount:0, createdAt:now, updatedAt:now, opsRevision:1}});
    return {};
  }
  if (status === 1 && row.expireTime != null && !inventory({...row,status}, now)) {
    fail('OPS_EXPIRED', '该积分商品已过期，请先核对有效期');
  }
  const opsRevision = (row.opsRevision ?? 0) + 1;
  if (!count(opsRevision)) fail('OPS_DATA_INVALID','库存版本异常，请核对');
  const result = await table.where({
    _id:id, clubVersion:1, stock:row.stock, status:row.status, redeemCount:row.redeemCount
  }).update({data:{stock,status,updatedAt:now,opsRevision}});
  if (result.stats.updated !== 1) fail('OPS_CONFLICT', '库存已变化，请刷新后重试');
  return {};
}

module.exports = { actions:{ stock, saveStock }, inventory };
