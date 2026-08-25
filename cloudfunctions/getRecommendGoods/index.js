// 云函数入口文件
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const { normalizeGoods } = require('./core');

/**
 * 获取推荐商品列表
 * 规则：isRecommend=true 排前面，剩余按 buyCount 降序
 * 固定返回4个商品
 */
exports.main = async (event, context) => {
  console.log('[云函数] [getRecommendGoods] 调用');

  try {
    const limit = 4;

    // 一次性查询所有状态为1的商品，按 isRecommend 降序、buyCount 降序排序
    const allRes = await db.collection('goods')
      .where({ status: 1 })
      .orderBy('isRecommend', 'desc')
      .orderBy('buyCount', 'desc')
      .orderBy('_id', 'asc')
      .limit(limit)
      .get();

    const recommendItems = (allRes.data || []).map(normalizeGoods);

    const newRes = await db.collection('goods')
      .where({ status: 1 })
      .orderBy('createdAt', 'desc')
      .orderBy('_id', 'asc')
      .limit(limit)
      .get();
    const newProducts = (newRes.data || []).map(normalizeGoods);

    // 按规范返回：小驼峰字段，_id 映射为 goodsId
    const result = recommendItems.slice(0, limit);

    return {
      success: true,
      data: result,
      sections: { hotProducts: result, newProducts }
    };
  } catch (err) {
    console.error('[云函数] [getRecommendGoods] 失败', { code: 'INTERNAL_ERROR' });
    return { success: false, code: 'INTERNAL_ERROR', errMsg: '首页商品加载失败，请稍后重试' };
  }
};
