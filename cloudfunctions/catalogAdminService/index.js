'use strict';

const cloud = require('wx-server-sdk');
const {
  CatalogAdminError,
  encodeCursor,
  normalizeProduct,
  normalizeStoredProduct,
  parseListInput,
  validateGoodsId
} = require('./core');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function createHandler(database, options = {}) {
  const command = database.command;
  const now = options.now || Date.now;
  const cursorSecret = options.cursorSecret || process.env.CATALOG_CURSOR_SECRET || 'catalog-admin-v1';

  async function authorize(openid) {
    if (!openid) throw new CatalogAdminError('UNAUTHENTICATED', '无法获取用户身份');
    const result = await database.collection('roles').where({ _openid: openid }).limit(2).get();
    const roles = result.data || [];
    if (roles.length !== 1 || !['admin', 'super_admin'].includes(roles[0].role)) {
      throw new CatalogAdminError('STAFF_FORBIDDEN', '此操作需要唯一管理员角色');
    }
  }

  function validateEvent(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw new CatalogAdminError('INVALID_ARGUMENT', '管理操作无效');
    }
    const allowedByAction = {
      list: ['action', 'status', 'keyword', 'cursor', 'pageSize'],
      get: ['action', 'goodsId'],
      create: ['action', 'product'],
      update: ['action', 'goodsId', 'expectedVersion', 'product'],
      setStatus: ['action', 'goodsId', 'expectedVersion', 'status']
    };
    const allowed = allowedByAction[event.action];
    if (!allowed) throw new CatalogAdminError('INVALID_ARGUMENT', '管理操作无效');
    const runtimeMetadata = ['userInfo', 'tcbContext'];
    const unknown = Object.keys(event).filter(key => !allowed.includes(key) && !runtimeMetadata.includes(key));
    if (unknown.some(key => ['openid', '_openid', 'role', 'isAdmin'].includes(key))) {
      throw new CatalogAdminError('STAFF_FORBIDDEN', '身份只能来自可信云环境');
    }
    if (unknown.length) throw new CatalogAdminError('INVALID_ARGUMENT', `请求包含不可写字段：${unknown.join(',')}`);
  }

  async function document(goodsId, source = database) {
    const result = await source.collection('goods').where({ _id: goodsId }).limit(2).get();
    const rows = result.data || [];
    if (rows.length > 1) throw new Error('duplicate goods id');
    return rows[0] || null;
  }

  async function list(event) {
    const input = parseListInput(event, cursorSecret);
    const filters = [];
    if (input.status !== null) filters.push({ status: input.status });
    if (input.keyword) filters.push({ searchText: database.RegExp({ regexp: input.keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), options: 'i' }) });
    if (input.cursor) filters.push(command.or([
      { updatedAt: command.lt(input.cursor.updatedAt) },
      command.and([{ updatedAt: input.cursor.updatedAt }, { _id: command.lt(input.cursor.goodsId) }])
    ]));
    const criteria = filters.length > 1 ? command.and(filters) : (filters[0] || {});
    const result = await database.collection('goods').where(criteria)
      .orderBy('updatedAt', 'desc').orderBy('_id', 'desc').limit(input.pageSize + 1).get();
    const rows = result.data || [];
    const page = rows.slice(0, input.pageSize);
    const hasMore = rows.length > input.pageSize;
    return {
      items: page.map(normalizeStoredProduct),
      hasMore,
      nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1], input, cursorSecret) : null
    };
  }

  async function get(event) {
    const row = await document(validateGoodsId(event.goodsId));
    if (!row) throw new CatalogAdminError('GOODS_NOT_FOUND', '商品不存在');
    return { product: normalizeStoredProduct(row) };
  }

  async function create(event, envId) {
    const product = normalizeProduct(event.product, { envId });
    const at = now();
    const result = await database.collection('goods').add({ data: {
      ...product, status: 0, buyCount: 0, version: 1, createdAt: at, updatedAt: at
    } });
    return { goodsId: result._id, status: 0, version: 1 };
  }

  function expectedVersion(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw new CatalogAdminError('INVALID_ARGUMENT', '管理版本无效');
    return value;
  }

  async function inTransaction(work) {
    const transaction = await database.startTransaction();
    let closed = false;
    try {
      const data = await work(transaction);
      await transaction.commit();
      closed = true;
      return data;
    } catch (error) {
      if (!closed) {
        try { await transaction.rollback(); } catch (_) { /* Preserve the original transaction error. */ }
      }
      throw error;
    }
  }

  async function update(event, envId) {
    const goodsId = validateGoodsId(event.goodsId);
    const expected = expectedVersion(event.expectedVersion);
    const product = normalizeProduct(event.product, { envId });
    return inTransaction(async transaction => {
      const current = await document(goodsId, transaction);
      if (!current) throw new CatalogAdminError('GOODS_NOT_FOUND', '商品不存在');
      const currentVersion = Number.isSafeInteger(current.version) && current.version >= 0 ? current.version : 0;
      if (currentVersion !== expected) throw new CatalogAdminError('VERSION_CONFLICT', '商品已被修改，请刷新后重试');
      const version = currentVersion + 1;
      await transaction.collection('goods').doc(goodsId).update({ data: { ...product, version, updatedAt: now() } });
      return { goodsId, status: current.status === 1 ? 1 : 0, version };
    });
  }

  async function setStatus(event, envId) {
    const goodsId = validateGoodsId(event.goodsId);
    const expected = expectedVersion(event.expectedVersion);
    if (event.status !== 0 && event.status !== 1) throw new CatalogAdminError('INVALID_ARGUMENT', '商品状态无效');
    return inTransaction(async transaction => {
      const current = await document(goodsId, transaction);
      if (!current) throw new CatalogAdminError('GOODS_NOT_FOUND', '商品不存在');
      const currentVersion = Number.isSafeInteger(current.version) && current.version >= 0 ? current.version : 0;
      if (currentVersion !== expected) throw new CatalogAdminError('VERSION_CONFLICT', '商品已被修改，请刷新后重试');
      if (event.status === 1) {
        try {
          normalizeProduct({
            name: current.name, priceCents: current.priceCents, imageUrl: current.imageUrl,
            detailImageUrls: Array.isArray(current.detailImageUrls) ? current.detailImageUrls : [],
            category: current.category, desc: current.desc || '', isRecommend: current.isRecommend === true,
            specConfig: current.specConfig
          }, { envId });
        } catch (error) {
          if (error instanceof CatalogAdminError) throw new CatalogAdminError('PRODUCT_NOT_PUBLISHABLE', '商品信息不完整，暂不能上架');
          throw error;
        }
      }
      const version = currentVersion + 1;
      await transaction.collection('goods').doc(goodsId).update({ data: { status: event.status, version, updatedAt: now() } });
      return { goodsId, status: event.status, version };
    });
  }

  return async (event = {}, context = {}) => {
    const openid = context.openid;
    await authorize(openid);
    validateEvent(event);
    switch (event.action) {
      case 'list': return list(event);
      case 'get': return get(event);
      case 'create': return create(event, context.envId);
      case 'update': return update(event, context.envId);
      case 'setStatus': return setStatus(event, context.envId);
      default: throw new CatalogAdminError('INVALID_ARGUMENT', '管理操作无效');
    }
  };
}

const handler = createHandler(db);
exports.main = async event => {
  try {
    const context = cloud.getWXContext();
    const data = await handler(event, { openid: context.OPENID, envId: context.ENV || process.env.TCB_ENV });
    return { success: true, data };
  } catch (error) {
    const expected = error instanceof CatalogAdminError;
    console.error('[云函数] [catalogAdminService] failed', { code: expected ? error.code : 'INTERNAL_ERROR' });
    return { success: false, code: expected ? error.code : 'INTERNAL_ERROR', errMsg: expected ? error.message : '商品管理服务暂时不可用' };
  }
};

exports._test = { createHandler };
