'use strict';

const cloud = require('./mini-sdk');
const { GoodsDetailError, normalizeDetail, validateGoodsId } = require('./core');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function createHandler(database) {
  return async event => {
    try {
      if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).some(key => !['goodsId', 'userInfo', 'tcbContext'].includes(key))) {
        throw new GoodsDetailError('INVALID_ARGUMENT', '查询参数无效');
      }
      const goodsId = validateGoodsId(event && event.goodsId);
      const result = await database.collection('goods').where({ _id: goodsId, status: 1 }).limit(1).get();
      const row = result.data && result.data[0];
      if (!row) throw new GoodsDetailError('GOODS_UNAVAILABLE', '商品已下架或不存在');
      return { success: true, data: { product: normalizeDetail(row) } };
    } catch (error) {
      const catalogFailure = error && error.name === 'CatalogError';
      const expected = error instanceof GoodsDetailError || catalogFailure;
      const code = catalogFailure ? error.code : (expected ? error.code : 'INTERNAL_ERROR');
      console.error('[云函数] [getGoodsDetail] failed', { code });
      return { success: false, code, errMsg: expected ? error.message : '商品详情加载失败，请稍后重试' };
    }
  };
}

exports.main = createHandler(db);
exports._test = { createHandler };

exports.main = cloud.protect(exports.main);
