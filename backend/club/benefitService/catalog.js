'use strict';

const { createHmac } = require('node:crypto');

// 独立编号，保留原有 scores_001…006 以及历史券的快照。
const CATALOG = [
  ['club_001', '甜讯随行包', '甜讯随行包 1 个', 1380, 'goods', null, 0, '/image/brand/tote.png'],
  ['club_002', '餐具包3人份', '含餐盘和餐叉，各 3 件', 100, 'goods', null, 0, '/image/brand/set.png'],
  ['club_003', '15元代金券', '满100元可用', 600, 'coupon', 15, 10000],
  ['club_004', '30元代金券', '满198元可用', 1200, 'coupon', 30, 19800],
  ['club_005', '随机8英寸蛋糕1个', '无使用门槛', 10688, 'coupon', null, 0],
  ['club_006', '随机4英寸蛋糕1个', '无使用门槛', 3588, 'coupon', null, 0],
  ['club_007', '随机卡通杯1个', '无使用门槛', 750, 'coupon', null, 0]
].map(([_id, title, desc, requiredScores, kind, faceValue, minSpendCents, imageUrl = '']) => ({
  _id, title, desc, requiredScores, kind, faceValue, faceUnit: faceValue ? '元' : '', minSpendCents, imageUrl, clubVersion: 1
}));

const OFFERS = [
  ['welcome15', '15元新人券', '无使用门槛', 15, 0],
  ['welcome30', '30元新人券', '满200元可用', 30, 20000],
  ['tea5', '5元下午茶券', '无使用门槛', 5, 0],
  ['welfare59', '59.9元福利券', '满199元可用', 59.9, 19900]
].map(([id, title, desc, faceValue, minSpendCents]) => ({
  id, title, desc, kind: 'coupon', faceValue, minSpendCents, faceUnit: '元', imageUrl: '', requiredScores: 0
}));

function keyedId(domain, values, secret) {
  if (typeof secret !== 'string' || secret.trim().length < 32) {
    throw Object.assign(new Error('活动暂未配置'), { code: 'CLUB_NOT_CONFIGURED' });
  }
  return createHmac('sha256', secret).update(JSON.stringify([domain, ...values])).digest('hex');
}

function giftId(cardNo, pin, secret) {
  return 'club_gift_' + keyedId('gift', [cardNo.trim().toUpperCase(), pin], secret);
}

function promoId(code, secret) {
  return 'club_promo_' + keyedId('promo', [code.trim().toUpperCase()], secret);
}

module.exports = { CATALOG, OFFERS, keyedId, giftId, promoId };
