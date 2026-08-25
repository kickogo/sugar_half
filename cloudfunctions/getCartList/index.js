'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const SPEC_KEYS = ['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'];

function formatSpec(spec, fallbackText) {
  if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
    const values = SPEC_KEYS.map(key => spec[key]);
    if (values.every(value => typeof value === 'string' && value.length > 0)) {
      return values.join(' · ');
    }
  }
  return typeof fallbackText === 'string' ? fallbackText : '';
}

exports.main = async () => {
  const startedAt = Date.now();
  try {
    const openid = cloud.getWXContext().OPENID;
    if (!openid) {
      return { success: false, code: 'UNAUTHENTICATED', errMsg: '无法获取用户身份' };
    }

    const result = await db.collection('cart').where({ _openid: openid }).get();
    const data = (result.data || []).map(item => {
      const legacyPrice = Number.isFinite(item.price) ? item.price : 0;
      const legacyBasePrice = Number.isFinite(item.basePrice) ? item.basePrice : legacyPrice;
      return {
        _id: item._id,
        goodsId: item.goodsId,
        name: item.name,
        spec: formatSpec(item.spec, item.specText || item.spec),
        specData: item.spec && typeof item.spec === 'object' ? item.spec : null,
        price: Number.isInteger(item.priceCents) ? item.priceCents / 100 : legacyPrice,
        priceCents: Number.isInteger(item.priceCents) ? item.priceCents : Math.round(legacyPrice * 100),
        basePrice: Number.isInteger(item.basePriceCents) ? item.basePriceCents / 100 : legacyBasePrice,
        basePriceCents: Number.isInteger(item.basePriceCents)
          ? item.basePriceCents
          : Math.round(legacyBasePrice * 100),
        quantity: item.quantity,
        imageUrl: item.imageUrl,
        specConfig: item.specConfig || null,
        checked: false
      };
    });

    console.log('[云函数] [getCartList] success', {
      count: data.length,
      durationMs: Date.now() - startedAt
    });
    return { success: true, data };
  } catch (_) {
    console.error('[云函数] [getCartList] failed', { durationMs: Date.now() - startedAt });
    return { success: false, code: 'INTERNAL_ERROR', errMsg: '购物车加载失败，请稍后重试' };
  }
};

exports._test = { formatSpec };
