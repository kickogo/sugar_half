'use strict';

const { CatalogAdminError, normalizeProduct, validateGoodsId } = require('./core');

function invalid(message) {
  throw new CatalogAdminError('INVALID_ARGUMENT', message);
}

function prepare(jobs, envId) {
  if (!Array.isArray(jobs) || !jobs.length || jobs.length > 50) invalid('每批请选择 1 至 50 件商品');
  const seen = new Set();
  return jobs.map(job => {
    if (!job || typeof job !== 'object' || Array.isArray(job) ||
        !['update', 'setStatus'].includes(job.action)) invalid('不支持的批量操作');
    const update = job.action === 'update';
    const keys = ['action', 'goodsId', 'expectedVersion', update ? 'product' : 'status'];
    if (Object.keys(job).length !== keys.length || !keys.every(k => Object.hasOwn(job, k))) {
      invalid('请检查批量操作的字段');
    }
    const goodsId = validateGoodsId(job.goodsId);
    if (seen.has(goodsId)) invalid('同一批中不能重复选择商品');
    seen.add(goodsId);
    if (!Number.isSafeInteger(job.expectedVersion) || job.expectedVersion < 0) invalid('管理版本无效');
    if (!update && job.status !== 0 && job.status !== 1) invalid('商品状态无效');
    return {
      goodsId, expectedVersion: job.expectedVersion,
      patch: update ? normalizeProduct(job.product, { envId }) : { status: job.status }
    };
  });
}

function validatePublication(current, envId) {
  try {
    normalizeProduct({
      name: current.name, priceCents: current.priceCents, imageUrl: current.imageUrl,
      detailImageUrls: current.detailImageUrls ?? [], category: current.category,
      desc: current.desc ?? '', isRecommend: current.isRecommend ?? false,
      addonEnabled: current.addonEnabled ?? false, addonPriceCents: current.addonPriceCents ?? null,
      specConfig: current.specConfig
    }, { envId });
  } catch (error) {
    if (!(error instanceof CatalogAdminError)) throw error;
    throw new CatalogAdminError('PRODUCT_NOT_PUBLISHABLE', '商品信息不完整，暂不能上架');
  }
}

// 一次读取全部商品，先核对每件商品，再在同一事务里按版本提交。
async function applyChanges(transaction, command, changes, envId, at) {
  const table = transaction.collection('goods');
  const ids = changes.map(item => item.goodsId);
  const result = await table.where({ _id: command.in(ids) }).limit(ids.length).get();
  const current = new Map(result.data.map(row => [row._id, row]));
  const updates = changes.map(({ goodsId, expectedVersion, patch }) => {
    const row = current.get(goodsId);
    if (!row) throw new CatalogAdminError('GOODS_NOT_FOUND', '商品不存在');
    if ((row.version ?? 0) !== expectedVersion || !Number.isSafeInteger(expectedVersion + 1)) {
      throw new CatalogAdminError('VERSION_CONFLICT', '商品已被修改，请刷新后重试');
    }
    if (patch.status === 1) validatePublication(row, envId);
    return { goodsId, patch, version: expectedVersion + 1, status: patch.status ?? row.status };
  });
  for (const { goodsId, patch, version } of updates) {
    const { stats } = await table.doc(goodsId).update({ data: { ...patch, version, updatedAt: at } });
    if (stats.updated !== 1) throw new CatalogAdminError('VERSION_CONFLICT', '商品已被修改，请刷新后重试');
  }
  return updates.map(({ goodsId, version, status }) => ({ goodsId, version, status }));
}

module.exports = { prepare, applyChanges };
