'use strict';

const { thresholds, quote } = require('../../backend/club/club-pricing');
const { collectionProgress } = require('../../backend/club/benefitService/collection-core');
const { nextBenefitCode } = require('./benefit-code');
const ok = data => ({ success:true,data });
const fail = (code,errMsg) => ({ success:false,code,errMsg });

// 本地模拟只保存当前浏览记录。模拟卡、优惠码和会员码不能在门店使用。
function createClub(profile, offers, now, orders = []) {
  const benefits = [], gifts = [], history = [];
  const claimed = new Set();
  const offerReceipts = new Map();
  const collectionClaims = new Map();
  const issued = new Map([['620260000001-886622',{amountCents:10000,status:'ACTIVE',expiresAt:Infinity}]]);
  const suspended = () => profile.memberStatus === 'SUSPENDED';
  let balanceCents = 0, growth = 0;
  const level = () => suspended() ? 1 : thresholds.filter(min => growth >= min).length;
  const coupon = id => benefits.find(row => row._id === id);

  function record(type,title,scoresChange) {
    profile.scores += scoresChange;
    history.unshift({_id:'log-' + history.length,type,title,scoresChange,createdAt:now()});
  }
  function collection() {
    // 仅在离线预览中模拟正式购买，排除商家练习单，不改动订单本身。
    const purchases = orders.filter(row => !row.demo).map(row => ({...row, paymentMode:'production'}));
    return collectionProgress(purchases, [...collectionClaims.values()], profile.scores);
  }
  function claimCollection(data) {
    const {threshold,requestId} = data;
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(requestId)) {
      return fail('INVALID_ARGUMENT','请检查领奖档位和请求编号');
    }
    const progress = collection();
    const milestone = progress.milestones.find(item => item.threshold === threshold);
    if (!milestone) return fail('INVALID_ARGUMENT','该图鉴奖励不存在');
    if (collectionClaims.has(requestId) && collectionClaims.get(requestId) !== threshold) {
      return fail('REQUEST_CONFLICT','请重新选择奖励');
    }
    if (!['ACTIVE','NONE'].includes(profile.memberStatus)) return fail('MEMBER_INACTIVE','此会员账户暂不可用，请联系门店');
    if (milestone.claimed) return {...ok({...progress,awarded:0}),idempotent:true};
    if (progress.goodsIds.length < threshold) return fail('COLLECTION_NOT_READY','点亮更多款蛋糕后再来领取');
    collectionClaims.set(requestId,threshold);
    record('collection','蛋糕图鉴 · 点亮 ' + threshold + ' 款',milestone.points);
    return ok({...collection(),awarded:milestone.points});
  }
  function handle(data,list) {
    const {action} = data;
    if (action === 'club.summary') return ok({enabled:true,memberStatus:profile.memberStatus,level:level(),growth,balanceCents,scores:profile.scores,
      offers:offers.filter(row=>row.enabled!==false).map(row => ({...row,claimed:claimed.has(row.id)})),gifts});
    if (action === 'club.ledger') return list(history,data);
    if (action === 'club.collection' || action === 'club.claimCollection') {
      const allowed = ['action','requestId','userInfo','tcbContext'];
      if (action === 'club.claimCollection') allowed.push('threshold');
      if (Object.keys(data).some(key => !allowed.includes(key))) return fail('INVALID_ARGUMENT','请检查图鉴请求参数');
      return action === 'club.collection' ? ok(collection()) : claimCollection(data);
    }
    if (suspended()) return fail('MEMBER_INACTIVE','会员已暂停');
    if (action === 'club.code') return ok({token:'00' + String(Math.floor(Math.random()*1e10)).padStart(10,'0'),expiresAt:now()+30000});
    if (action === 'club.bindGift') {
      const card = issued.get(data.cardNo+'-'+data.pin);
      if (!card || card.status!=='ACTIVE' || card.expiresAt<=now()) return fail('GIFT_UNAVAILABLE','卡密不匹配或此卡已经绑定');
      card.status='BOUND';
      const item = {title:'甜讯礼品卡',amountCents:card.amountCents,createdAt:now()};
      gifts.push(item);
      balanceCents += item.amountCents;
      return ok({...item,balanceCents});
    }
    if (action === 'club.claim' || action === 'club.promo') {
      const promo = action === 'club.promo';
      if (promo && String(data.code).toUpperCase() !== 'SWEET5') return fail('PROMO_UNAVAILABLE','优惠码无效');
      const id = promo ? 'tea5' : data.offerId;
      const key = data.requestId && action + ':' + data.requestId;
      const receipt = key && offerReceipts.get(key);
      if (receipt) {
        if (receipt.id !== id) return fail('REQUEST_CONFLICT','本次请求与原操作不一致');
        return {...ok({claimed:receipt.offerIds.length,offerIds:[...receipt.offerIds]}),idempotent:true};
      }
      if (offers.some(row=>row.id===id && row.enabled===false)) return fail('OFFER_UNAVAILABLE','活动已暂停');
      const selected = offers.filter(row => row.enabled!==false && !claimed.has(row.id) && (id === 'all' ? row.id !== 'welfare59' : row.id === id));
      if (!selected.length) return fail('ALREADY_CLAIMED','已经领取，请到我的券查看');
      for (const item of selected) {
        claimed.add(item.id);
        benefits.unshift({_id:item.id,clubVersion:1,benefitCode:nextBenefitCode(),itemSnapshot:{...item},
          source:'offer',status:'ACTIVE',createdAt:now(),expiresAt:now()+(item.days||30)*86400000});
      }
      const offerIds = selected.map(row => row.id);
      if (key) offerReceipts.set(key,{id,offerIds:[...offerIds]});
      return ok({claimed:selected.length,offerIds});
    }
    return fail('FORBIDDEN_ACTION','仅限离线顾客体验');
  }
  function price(order,chosen,quoting) {
    if (!chosen) return fail('INVALID_ARGUMENT','请重新获取会员价格');
    const item = coupon(chosen.benefitId);
    if (chosen.benefitId && (!item || item.status !== 'ACTIVE' || item.expiresAt <= now())) return fail('CLUB_COUPON_UNAVAILABLE','该券当前不可用');
    try {
      const result = quote({level:level(),balanceCents}, order.subtotalCents, order.deliveryFeeCents, item, chosen.useBalance);
      if (suspended()) {
        if (item || chosen.useBalance) return fail('CLUB_MEMBER_INACTIVE','会员已暂停');
        Object.assign(result,{earnedScores:0,earnedGrowth:0,rateTenths:0});
      }
      if (!quoting) {
        if (result.totalPriceCents !== chosen.expectedTotalCents) return fail('CLUB_PRICE_CHANGED','金额变动，请重新确认');
        balanceCents -= result.balanceUsedCents;
        if (item) item.status = 'LOCKED';
        result.benefitId = chosen.benefitId;
      }
      return ok(result);
    } catch (error) { return fail(error.code,error.message); }
  }
  return {handle,benefits,record,price,history,issued,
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
module.exports = { createClub, emptyCollection: () => collectionProgress([],[],0) };
