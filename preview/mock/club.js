'use strict';

const { thresholds, quote } = require('../../backend/club/club-pricing');
const ok = data => ({ success:true,data });
const fail = (code,errMsg) => ({ success:false,code,errMsg });

// 本地模拟只保存当前浏览记录。模拟卡、优惠码和会员码不能在门店使用。
function createClub(profile, offers, now) {
  const benefits = [], gifts = [], history = [];
  const claimed = new Set();
  let balanceCents = 0, growth = 0;
  const level = () => thresholds.filter(min => growth >= min).length;
  const coupon = id => benefits.find(row => row._id === id);

  function record(type,title,scoresChange) {
    profile.scores += scoresChange;
    history.unshift({_id:'log-' + history.length,type,title,scoresChange,createdAt:now()});
  }
  function handle(data,list) {
    const {action} = data;
    if (action === 'club.summary') return ok({enabled:true,level:level(),growth,balanceCents,scores:profile.scores,
      offers:offers.map(row => ({...row,claimed:claimed.has(row.id)})),gifts});
    if (action === 'club.ledger') return list(history,data);
    if (action === 'club.code') return ok({token:'00' + String(Math.floor(Math.random()*1e10)).padStart(10,'0'),expiresAt:now()+30000});
    if (action === 'club.bindGift') {
      if (data.cardNo !== '620260000001' || data.pin !== '886622' || gifts.length) return fail('GIFT_UNAVAILABLE','卡密不匹配或此卡已经绑定');
      const item = {title:'甜讯礼品卡',amountCents:10000,createdAt:now()};
      gifts.push(item);
      balanceCents += item.amountCents;
      return ok({...item,balanceCents});
    }
    if (action === 'club.claim' || action === 'club.promo') {
      const promo = action === 'club.promo';
      if (promo && String(data.code).toUpperCase() !== 'SWEET5') return fail('PROMO_UNAVAILABLE','优惠码无效');
      const id = promo ? 'tea5' : data.offerId;
      const selected = offers.filter(row => !claimed.has(row.id) && (id === 'all' ? row.id !== 'welfare59' : row.id === id));
      if (!selected.length) return fail('ALREADY_CLAIMED','已经领取，请到我的券查看');
      for (const item of selected) {
        claimed.add(item.id);
        benefits.unshift({_id:item.id,clubVersion:1,benefitCode:'PREVIEW-' + item.id,itemSnapshot:item,
          source:'offer',status:'ACTIVE',createdAt:now(),expiresAt:now()+30*86400000});
      }
      return ok({claimed:selected.length,offerIds:selected.map(row => row.id)});
    }
    return fail('FORBIDDEN_ACTION','仅限离线顾客体验');
  }
  function price(order,chosen,quoting) {
    if (!chosen) return fail('INVALID_ARGUMENT','请重新获取会员价格');
    const item = coupon(chosen.benefitId);
    if (chosen.benefitId && (!item || item.status !== 'ACTIVE' || item.expiresAt <= now())) return fail('CLUB_COUPON_UNAVAILABLE','该券当前不可用');
    try {
      const result = quote({level:level(),balanceCents}, order.subtotalCents, order.deliveryFeeCents, item, chosen.useBalance);
      if (!quoting) {
        if (result.totalPriceCents !== chosen.expectedTotalCents) return fail('CLUB_PRICE_CHANGED','金额变动，请重新确认');
        balanceCents -= result.balanceUsedCents;
        if (item) item.status = 'LOCKED';
        result.benefitId = chosen.benefitId;
      }
      return ok(result);
    } catch (error) { return fail(error.code,error.message); }
  }
  return {handle,benefits,record,price,
    pay({club}) {
      if (!club) return;
      if (club.benefitId) coupon(club.benefitId).status = 'USED';
      growth += club.earnedGrowth;
      if (club.earnedScores) record('award','消费赠分',club.earnedScores);
    },
    freeze({club}) {
      if (club && club.earnedScores && profile.scores) record('freeze','退款审核中',-Math.min(club.earnedScores,profile.scores));
    },
    cancel({club}) {
      if (!club) return;
      if (club.benefitId) coupon(club.benefitId).status = 'ACTIVE';
      balanceCents += club.balanceUsedCents;
    }
  };
}
module.exports = { createClub };
