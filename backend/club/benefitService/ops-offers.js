'use strict';

const { OFFERS } = require('./catalog');
const key = id => 'club_offer_' + id;
const money = cents => (cents / 100).toFixed(2).replace(/\.?0+$/, '');
const inRange = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const conflict = () => Object.assign(new Error('活动已更新，请刷新后重新编辑'), { code:'OPS_CONFLICT' });

function valid(row) {
  return typeof row.title === 'string' && row.title.trim() && Array.from(row.title.trim()).length <= 24 &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(row.title) && typeof row.enabled === 'boolean' &&
    inRange(row.faceCents,1,999999) && inRange(row.minSpendCents,0,9999999) && inRange(row.days,1,365);
}

function config(base,row) {
  if (!row) return {id:base.id,title:base.title,faceCents:Math.round(base.faceValue*100),
    minSpendCents:base.minSpendCents,days:30,enabled:true,version:0};
  if (!valid(row) || !inRange(row.version,1,Number.MAX_SAFE_INTEGER - 1) || row.kind !== 'club_offer') {
    throw Object.assign(new Error('活动配置异常，请联系门店'), {code:'OPS_OFFER_DATA'});
  }
  const {title,faceCents,minSpendCents,days,enabled,version} = row;
  return {id:base.id,title,faceCents,minSpendCents,days,enabled,version};
}

// 无配置时沿用原活动。已有券保留发放时的快照，不从当前配置推算。
async function offers({tx,command}) {
  const ids = OFFERS.map(base => key(base.id));
  const {data} = await tx.collection('public_config').where({_id:command.in(ids)}).limit(ids.length).get();
  return {items:OFFERS.map(base => config(base,data.find(row => row._id === key(base.id))))};
}

async function activeOffers(tx,command) {
  const {items} = await offers({tx,command});
  return items.filter(row => row.enabled).map(({id,title,faceCents,minSpendCents,days}) => ({
    id,title,faceValue:faceCents/100,minSpendCents,days,faceUnit:'元',kind:'coupon',imageUrl:'',requiredScores:0,
    desc:minSpendCents ? '满' + money(minSpendCents) + '元可用' : '无使用门槛'
  }));
}

async function saveOffer({tx,event,now}) {
  const {id,title,faceCents,minSpendCents,days,enabled,version} = event;
  const base = OFFERS.find(row => row.id === id);
  if (!base || !valid(event)) throw Object.assign(new Error('请检查券名称、金额、门槛和有效期'), {code:'OPS_INVALID'});
  const table = tx.collection('public_config');
  const _id = key(id);
  const current = config(base,(await table.doc(_id).get()).data);
  if (current.version !== version) throw conflict();
  const data = {kind:'club_offer',title:title.trim(),faceCents,minSpendCents,days,enabled,version:version+1,updatedAt:now};
  if (version === 0) await table.add({data:{_id,...data}});
  else {
    const updated = await table.where({_id,version}).update({data});
    if (updated.stats.updated !== 1) throw conflict();
  }
  return {};
}

module.exports = { actions:{offers,saveOffer}, activeOffers };
