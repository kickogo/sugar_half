'use strict';

const club = require('../../services/club');
const benefits = require('../../services/benefits');
const orders = require('../../services/orders');
const { TIERS, isInactive } = require('../../utils/tiers');

const yuan = cents => (cents / 100).toFixed(2);
const valid = n => Number.isSafeInteger(n) && n >= 0;

function intent(data) {
  const { cartItemIds, fulfillmentType, config, selectedAddressId, addressSource, address, benefitId, useBalance } = data;
  return { cartItemIds, fulfillmentType,storeConfigVersion:config.storeConfigVersion,
    ...(fulfillmentType !== 'DELIVERY' ? {} : addressSource === 'saved' ? {addressId:selectedAddressId} : {address}),
    club:{benefitId,useBalance} };
}

async function availableCoupons(active) {
  const coupons = [{id:'',label:'不使用优惠券'}];
  const seen = new Set();
  let cursor;
  do {
    const res = await benefits.listBenefits(cursor);
    if (!active()) return [];
    const data = res.result && res.result.success && res.result.data;
    if (!data || !Array.isArray(data.items)) throw new Error('优惠券暂时不可用');
    for (const row of data.items) {
      const item = row.itemSnapshot;
      if (row.clubVersion !== 1 || row.status !== 'ACTIVE' || !row._id || !item ||
          item.kind !== 'coupon' || !(item.faceValue > 0)) continue;
      coupons.push({id:row._id,label:item.title + ' · ' + item.desc});
    }
    if (!data.hasMore) break;
    cursor = data.nextCursor;
    if (!cursor || seen.has(cursor)) throw new Error('请重新加载优惠券');
    seen.add(cursor);
  } while (active());
  return coupons;
}

const methods = {
  async loadClub() {
    if (!this._pageActive || !this.data.clubEnabled || this.data.submitting) return;
    const visit = this._clubVisit = {};
    const active = () => this._pageActive && visit === this._clubVisit;
    this._clubPrice = null;
    this.setData({clubLoading:true,clubPricing:false,clubError:'',clubQuote:null,
      coupons:[],couponIndex:0,canUseBalance:false,balanceText:'0.00'});
    try {
      const [member, coupons] = await Promise.all([club.summary(),availableCoupons(active)]);
      if (!active()) return;
      if (!member.enabled || !valid(member.balanceCents)) throw new Error('会员信息暂不可用，请刷新');
      if (isInactive(member.memberStatus)) {
        coupons.splice(1);
        this.setData({useBalance:false});
      }
      const index = Math.max(0,coupons.findIndex(row => row.id === this.data.benefitId));
      this.setData({clubLoading:false,coupons,couponIndex:index,benefitId:coupons[index].id,
        balanceText:yuan(member.balanceCents),canUseBalance:!isInactive(member.memberStatus) && member.balanceCents > 0,
        useBalance:this.data.useBalance && member.balanceCents > 0});
      return this.refreshPrice();
    } catch (error) {
      if (active()) this.setData({clubLoading:false,clubError:'未能读取会员权益，请重试'});
    }
  },
  selectCoupon(e) {
    if (this.data.submitting || this.data.clubLoading) return;
    const index = Number(e.detail.value);
    const item = this.data.coupons[index];
    if (!item) return;
    this.setData({couponIndex:index,benefitId:item.id});
    return this.refreshPrice();
  },
  toggleBalance() {
    if (this.data.submitting || this.data.clubLoading || !this.data.canUseBalance) return;
    this.setData({useBalance:!this.data.useBalance});
    return this.refreshPrice();
  },
  async refreshPrice() {
    if (!this._pageActive || !this.data.clubEnabled || this.data.clubLoading || !this.data.coupons.length || this.data.submitting) return;
    const request = this._clubPrice = {};
    const { fulfillmentType, route } = this.data;
    this.setData({clubQuote:null,clubPricing:false,clubError:''});
    if (fulfillmentType === 'DELIVERY' && !route) return;
    this.setData({clubPricing:true});
    try {
      const { result } = await orders.quoteClub(intent(this.data));
      if (!this._pageActive || this._clubPrice !== request) return;
      const q = result && result.success && result.data;
      if (!q) throw new Error(result && result.errMsg || '价格暂时不可用');
      const tier = TIERS[q.level-1];
      if (!tier || ![q.subtotalCents,q.deliveryFeeCents,q.discountCents,q.couponCents,q.balanceUsedCents,q.totalPriceCents,
        q.earnedScores,q.earnedGrowth].every(valid) || !q.totalPriceCents ||
        q.subtotalCents !== Math.round(Number(this.data.subtotalText) * 100) ||
        q.deliveryFeeCents !== (route ? route.deliveryFeeCents : 0) ||
        q.totalPriceCents !== q.subtotalCents + q.deliveryFeeCents - q.discountCents - q.couponCents - q.balanceUsedCents) {
        throw new Error('商品或配送费已变化，请重新确认');
      }
      this.setData({clubPricing:false,totalText:yuan(q.totalPriceCents),clubQuote:{
        ...q,tier:tier.name + ' · ' + tier.discountText,discount:yuan(q.discountCents),
        coupon:yuan(q.couponCents),balance:yuan(q.balanceUsedCents)
      }});
    } catch (error) {
      if (this._pageActive && this._clubPrice === request) {
        this.setData({clubPricing:false,clubError:error.errMsg ? '请检查网络后重试' : error.message || '会员价计算失败'});
      }
    }
  }
};
module.exports = { methods, intent };
