'use strict';

const club = require('../../services/club');
const benefits = require('../../services/benefits');
const orders = require('../../services/orders');
const { TIERS, isInactive } = require('../../utils/tiers');
const { isSameSpec } = require('../../utils/goods-spec');
const { prepareAddon } = require('../../utils/checkout-addon');

const yuan = cents => (cents / 100).toFixed(2);
const valid = n => Number.isSafeInteger(n) && n >= 0;

function intent(data) {
  const { cartItemIds, fulfillmentType, config, selectedAddressId, addressSource, address, benefitId, useBalance, selectedAddon } = data;
  return { cartItemIds, fulfillmentType,storeConfigVersion:config.storeConfigVersion,
    ...(fulfillmentType !== 'DELIVERY' ? {} : addressSource === 'saved' ? {addressId:selectedAddressId} : {address}),
    ...(selectedAddon ? { addon: selectedAddon } : {}), club:{benefitId,useBalance} };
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
      const amount = item.title.includes(item.faceValue + '元') ? '' : ' · 减' + item.faceValue + '元';
      coupons.push({id:row._id,label:item.title + amount + ' · ' + item.desc});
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
    const prior = this.data.addons?.[this.data.addonIndex];
    const selected = this.data.selectedAddon;
    if (prior && selected) this._requestedAddon = { ...prior, spec: selected.spec };
    this.setData({clubLoading:true,clubPricing:false,clubError:'',clubQuote:null,addonUnavailable:false,
      coupons:[],couponIndex:0,canUseBalance:false,balanceText:'0.00',addons:[],addonIndex:0,addonLayers:[],selectedAddon:null,
      subtotalText:yuan(this._baseSubtotalCents || 0)});
    try {
      const addonRequest = orders.listAddons().catch(() => null);
      const [member, coupons, addonResult] = await Promise.all([club.summary(), availableCoupons(active), addonRequest]);
      if (!active()) return;
      if (!member.enabled || !valid(member.balanceCents)) throw new Error('会员信息暂不可用，请刷新');
      if (isInactive(member.memberStatus)) {
        coupons.splice(1);
        this.setData({useBalance:false});
      }
      const offers = addonResult?.result;
      const available = offers?.success === true && Array.isArray(offers.data?.items);
      const serverAddons = available ? offers.data.items : [];
      const addons = [{ goodsId:'', name:'不参加', layers:[] }, ...serverAddons.map(prepareAddon).filter(Boolean)];
      const index = Math.max(0,coupons.findIndex(row => row.id === this.data.benefitId));
      this.setData({clubLoading:false,coupons,couponIndex:index,benefitId:coupons[index].id,addons,addonIndex:0,addonUnavailable:!available,
        balanceText:yuan(member.balanceCents),canUseBalance:!isInactive(member.memberStatus) && member.balanceCents > 0,
        useBalance:this.data.useBalance && member.balanceCents > 0});
      const wanted = this._requestedAddon;
      if (wanted) {
        this._requestedAddon = null;
        const i = addons.findIndex(row => row.goodsId === wanted.goodsId && row.name === wanted.name && row.cents === wanted.cents);
        if (i > 0) {
          const row = addons[i];
          const layers = row.layers.map(layer => ({...layer,index:layer.names.indexOf(wanted.spec[layer.key])}));
          const spec = {...row.spec};
          for (const layer of layers) spec[layer.key] = layer.names[layer.index];
          if (isSameSpec(spec, wanted.spec)) {
            this.setData({ addonIndex:i, addonLayers:layers, selectedAddon:{goodsId:row.goodsId,spec,quantity:1},
              subtotalText:yuan(this._baseSubtotalCents + row.cents) });
            return this.refreshPrice();
          }
        }
        wx.showToast({ title:available ? '加价购已变化，请重新选择' : '加价购读取失败，未加入订单', icon:'none' });
      }
      return this.refreshPrice();
    } catch (error) {
      if (active()) this.setData({clubLoading:false,clubError:'未能读取会员权益，请重试'});
    }
  },
  selectAddon(e) {
    if (this.data.submitting || this.data.clubLoading) return;
    const index = Number(e.detail.value);
    const addon = this.data.addons[index];
    if (!addon || index === this.data.addonIndex) return;
    const selectedAddon = addon.goodsId ? { goodsId:addon.goodsId, spec:{...addon.spec}, quantity:1 } : null;
    const subtotalCents = (this._baseSubtotalCents || 0) + (selectedAddon ? addon.cents : 0);
    this.setData({ addonIndex:index, addonLayers:addon.layers, selectedAddon, subtotalText:(subtotalCents / 100).toFixed(2) });
    return this.refreshPrice();
  },
  selectAddonLayer(e) {
    const { submitting, clubLoading, selectedAddon, addonLayers } = this.data;
    if (submitting || clubLoading || !selectedAddon || !addonLayers) return;
    const layer = addonLayers.find(item => item.key === e.currentTarget.dataset.layer);
    const index = Number(e.detail.value);
    if (!layer || !Number.isInteger(index) || !layer.names[index] || layer.index === index) return;
    this.setData({
      addonLayers:addonLayers.map(item => item === layer ? {...item,index} : item),
      selectedAddon:{...selectedAddon, spec:{...selectedAddon.spec, [layer.key]:layer.names[index]}}
    });
    return this.refreshPrice();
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
