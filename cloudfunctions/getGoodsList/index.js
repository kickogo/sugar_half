'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

exports.main = async () => {
  const startedAt = Date.now();
  try {
    const result = await db.collection('goods')
      .where({ status: 1 })
      .orderBy('buyCount', 'desc')
      .limit(100)
      .get();
    const data = (result.data || []).filter(item => (
      typeof item._id === 'string' &&
      typeof item.name === 'string' &&
      Number.isFinite(item.price) &&
      item.price >= 0
    )).map(item => ({
      goodsId: item._id,
      name: item.name,
      price: item.price,
      priceCents: Math.round(item.price * 100),
      imageUrl: item.imageUrl,
      desc: item.desc || '',
      stampText: item.stampText || '',
      category: item.category || '',
      specConfig: item.specConfig || null
    }));
    console.log('[云函数] [getGoodsList] success', {
      count: data.length,
      durationMs: Date.now() - startedAt
    });
    return { success: true, data };
  } catch (_) {
    console.error('[云函数] [getGoodsList] failed', { durationMs: Date.now() - startedAt });
    return { success: false, code: 'INTERNAL_ERROR', errMsg: '商品加载失败，请稍后重试' };
  }
};
