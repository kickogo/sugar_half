'use strict';

const KEY='merchant.attributeGroups.v1';
const fields=['size','filling','card','candle','mention','packaging','cream'];
const type=key=>key==='filling2'?'filling':key;
const copy=value=>JSON.parse(JSON.stringify(value));

function yuanToCents(value) {
  const text=String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const cents=Math.round(Number(text)*100);
  return Number.isSafeInteger(cents)?cents:null;
}
function minimumYuan(options) {
  const amounts=options.map(item=>yuanToCents(item.priceYuan));
  if (!amounts.length || amounts.includes(null)) return '';
  return (Math.min(...amounts)/100).toFixed(2);
}
function clean(value,max) {
  const name=typeof value==='string'?value.trim():'';
  return name && Array.from(name).length<=max && !/[\u0000-\u001f\u007f]/.test(name)?name:'';
}
function normalize(key,options) {
  if (!fields.includes(key)) throw new Error('属性类型无效');
  if (!Array.isArray(options)||!options.length||options.length>30) throw new Error('请保留 1 至 30 个选项');
  const seen=new Set();
  const result=options.map(item=>{
    const name=clean(item && item.name,40);
    if (!name) throw new Error('选项名不能为空，最多 40 个字');
    if (seen.has(name)) throw new Error('存在重复选项「'+name+'」');
    seen.add(name);
    if (!['size','cream','packaging'].includes(key)) return {name,priceYuan:''};
    const cents=yuanToCents(item.priceYuan);
    if (cents===null || cents>(key==='size'?10000000:1000000)) {
      throw new Error('请核对「'+name+'」的'+(key==='size'?'售价':'加价')+'，最多两位小数');
    }
    return {name,priceYuan:(cents/100).toFixed(2)};
  });
  if (key==='size') {
    const prices=result.map(item=>yuanToCents(item.priceYuan));
    if (Math.max(...prices)-Math.min(...prices)>1000000) throw new Error('尺寸最高与最低售价相差不能超过 1 万元');
  }
  return result;
}
function normalizePair(options) {
  return {
    upper:normalize('filling',options && options.upper),
    lower:normalize('filling',options && options.lower)
  };
}
function pairPreview(options) {
  const names=items=>items.map(item=>item.name||'待填写').join('、');
  return '上层　'+names(options.upper)+'\n下层　'+names(options.lower);
}
function changeGroups(current,job) {
  const {action,key,expectedVersion}=job;
  const name=clean(job.name,24);
  if (!name) throw new Error('请填写 1 至 24 个字的属性组名称');
  const existing=current.find(g=>g.name===name);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion!==(existing?existing.version:0)) {
    throw new Error(existing && expectedVersion===0?'属性组已存在，请先确认覆盖':'属性组已更新，请重新打开');
  }
  const rest=current.filter(g=>g.name!==name);
  if (action==='remove' && existing) return rest;
  if (action!=='save') throw new Error('属性组操作无效');
  if (existing && existing.key!==key) throw new Error('其他类型已使用该组名，请更换名称');
  const options=key==='fillingPair'?normalizePair(job.options):normalize(key,job.options);
  const preview=key==='fillingPair'?pairPreview(options):options.map(o=>o.name+(o.priceYuan?(key==='size'?' ¥':' +¥')+o.priceYuan:'')).join('、');
  return [{key,name,options,preview,version:Math.max(Date.now(),expectedVersion+1)},...rest];
}

function list(client) {
  const groups=client.attributeGroups?client.attributeGroups():client.getStorageSync?.(KEY);
  return Array.isArray(groups)?copy(groups):[];
}
async function persist(client,job) {
  if (client.writeAttribute) return client.writeAttribute(job);
  const next=changeGroups(list(client),job);
  try { client.setStorageSync(KEY,next); }
  catch (_) { throw new Error('保存失败，请检查本机存储空间'); }
}
function save(client,key,name,options,expectedVersion=0) {
  return persist(client,{action:'save',key:type(key),name,options:copy(options),expectedVersion});
}
function remove(client,group) {
  return persist(client,{action:'remove',name:group.name,expectedVersion:group.version});
}

// 属性组只提供独立副本。修改或删除属性组不会重写已经发布的商品。
function apply(form,group,targetKey) {
  if (group.key==='fillingPair' && targetKey==='both') {
    const pair=normalizePair(group.options);
    const result=copy(form);
    result.doubleLayer=true;
    result.specConfig.filling=pair.upper;
    result.specConfig.filling2=pair.lower;
    return result;
  }
  const target=targetKey==='both'?'filling':type(targetKey);
  if (group.key!==target) throw new Error('属性组与当前规格类型不匹配');
  const options=normalize(group.key,group.options);
  const result=copy(form);
  if (targetKey==='both'||targetKey==='filling2') result.doubleLayer=true;
  if (targetKey==='both') {
    result.specConfig.filling=options;
    result.specConfig.filling2=copy(options);
  } else result.specConfig[targetKey]=options;
  if (targetKey==='size') result.priceYuan=minimumYuan(options);
  return result;
}

module.exports={pairPreview,list,save,remove,apply,changeGroups,minimumYuan,yuanToCents};
