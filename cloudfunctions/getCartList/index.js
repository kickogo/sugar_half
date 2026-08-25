'use strict';

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const SPEC_KEYS = ['size', 'filling', 'card', 'candle', 'mention', 'packaging', 'cream'];
const PRICED_SPEC_KEYS = new Set(['size', 'packaging', 'cream']);
const GOODS_QUERY_BATCH_SIZE = 10;

async function getCurrentGoods(goodsIds) {
  const batches = [];
  for (let index = 0; index < goodsIds.length; index += GOODS_QUERY_BATCH_SIZE) {
    batches.push(goodsIds.slice(index, index + GOODS_QUERY_BATCH_SIZE));
  }
  const results = await Promise.all(batches.map(ids => db.collection('goods')
    .where({ _id: _.in(ids) })
    .limit(GOODS_QUERY_BATCH_SIZE)
    .get()));
  return results.flatMap(result => result.data || []).filter(goods => goods.status === 1);
}

function normalizeSpecConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  const result = {};
  for (const key of SPEC_KEYS) {
    const options = config[key];
    if (!Array.isArray(options) || options.length === 0) return null;
    result[key] = [];
    for (const option of options) {
      if (!PRICED_SPEC_KEYS.has(key)) {
        if (typeof option !== 'string' || !option) return null;
        result[key].push(option);
        continue;
      }
      if (!option || typeof option !== 'object' || typeof option.name !== 'string' || !option.name) return null;
      const priceDeltaCents = Number.isSafeInteger(option.priceDeltaCents) && option.priceDeltaCents >= 0
        ? option.priceDeltaCents
        : Math.round(Number(option.price) * 100);
      if (!Number.isSafeInteger(priceDeltaCents) || priceDeltaCents < 0) return null;
      result[key].push({ name: option.name, priceDeltaCents, price: priceDeltaCents / 100 });
    }
  }
  return result;
}

function currentGoodsContract(goods) {
  if (!goods) return null;
  const specConfig = normalizeSpecConfig(goods.specConfig);
  const priceCents = Number.isSafeInteger(goods.priceCents) && goods.priceCents >= 0
    ? goods.priceCents
    : Math.round(Number(goods.price) * 100);
  if (!specConfig || !Number.isSafeInteger(priceCents) || priceCents < 0) return null;
  return { specConfig, priceCents };
}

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
    const goodsIds = [...new Set((result.data || [])
      .map(item => item.goodsId)
      .filter(value => typeof value === 'string' && value))];
    const goodsRows = goodsIds.length ? await getCurrentGoods(goodsIds) : [];
    const currentGoods = new Map(goodsRows.map(goods => [goods._id, currentGoodsContract(goods)]));
    const data = (result.data || []).map(item => {
      const legacyPrice = Number.isFinite(item.price) ? item.price : 0;
      const legacyBasePrice = Number.isFinite(item.basePrice) ? item.basePrice : legacyPrice;
      const goodsContract = currentGoods.get(item.goodsId);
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
        // Historical snapshots remain displayable, but editing is only enabled
        // with the current active goods specification contract.
        specConfig: goodsContract ? goodsContract.specConfig : null,
        currentBasePriceCents: goodsContract ? goodsContract.priceCents : null,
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

exports._test = { currentGoodsContract, formatSpec, getCurrentGoods, normalizeSpecConfig };
