'use strict';

const attributes=require('./attribute-groups');
const CATEGORIES = require('../constants/catalog-categories');

const BATCH_LIMIT=50;
const clone = value => JSON.parse(JSON.stringify(value));
function cakeSpec() {
  const priced=(name,priceDeltaCents=0)=>({name,priceDeltaCents});
  const filling=['桑椹莓莓','芋泥啵啵','布丁燕麦脆'];
  return {
    size:[priced('6寸 2-3人份'),priced('8寸 4-6人份',4000),priced('10寸 8-10人份',8000)],
    filling, filling2:filling.slice(), card:['需要','不需要'], candle:['数字蜡烛','长条蜡烛','无需蜡烛'],
    mention:['需要','不需要'], packaging:[priced('礼盒'),priced('保冷包',500)],
    cream:[priced('无需增量'),priced('加奶油1份',800)]
  };
}

const scopes=[
  {id:'layers',name:'夹心口味',hint:'仅替换夹心层数及口味，保留尺寸与其他选项。'},
  {id:'size',name:'尺寸与售价',hint:'按来源的各尺寸实际售价替换，保留其他选项。'},
  {id:'all',name:'整套规格',hint:'替换全部规格和尺寸售价，保留图片及其他商品资料。'},
  {id:'double',name:'单层转双层',hint:'每款商品分别用自己的原夹心作为上、下层口味。已是双层的商品会跳过。'}
];
function groupSources(client,scope) {
  const key=scope==='layers'?'filling':scope==='size'?'size':null;
  if (!key) return [];
  return attributes.list(client).filter(g=>g.key===key || (key==='filling' && g.key==='fillingPair')).map(group=>{
    const specConfig=cakeSpec();
    const source={name:'属性组 · '+group.name,specConfig};
    if (group.key==='fillingPair') {
      specConfig.filling=group.options.upper.map(item=>item.name);
      specConfig.filling2=group.options.lower.map(item=>item.name);
    } else if (key==='filling') {
      specConfig.filling=group.options.map(o=>o.name);
      specConfig.filling2=specConfig.filling.slice();
    } else {
      source.priceCents=parsePrice(attributes.minimumYuan(group.options));
      specConfig.size=group.options.map(o=>({name:o.name,priceDeltaCents:parsePrice(o.priceYuan)-source.priceCents}));
    }
    return source;
  });
}
function sizePreview(source) {
  return source.specConfig.size.map(item=>{
    const cents=source.priceCents+(item.priceDeltaCents??Math.round(item.price*100));
    return item.name+(Number.isSafeInteger(cents)?' ¥'+(cents/100).toFixed(2):'');
  }).join('、');
}
function summary(config) {
  if (!config || !Array.isArray(config.size) || !Array.isArray(config.filling)) return '请完善规格';
  const kind=config.filling2?'双层夹心':config.filling.length===1 && config.filling[0]==='无夹心'?'无夹心':'单层夹心';
  return config.size.length+' 种尺寸 · '+kind;
}
function parsePrice(value) {
  const text=String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text) || Number(text)>100000) throw new Error('请输入 0 至 100000 元的价格，最多两位小数');
  return Math.round(Number(text)*100);
}
function normalizeSpec(config) {
  if (!config || !config.filling || !config.size) throw new Error('商品规格不完整，请先编辑修复');
  const spec=clone(config);
  for (const key of ['size','packaging','cream']) {
    if (!Array.isArray(spec[key])) throw new Error('商品规格不完整，请先编辑修复');
    spec[key]=spec[key].map(opt=>({name:opt.name,priceDeltaCents:opt.priceDeltaCents==null ? Math.round(opt.price*100) : opt.priceDeltaCents}));
  }
  return spec;
}

// 始终从读取的记录生成白名单写入内容，保留被选商品自己的图片、推荐和加价购设置。
function writableProduct(row) {
  return {
    name:row.name,priceCents:row.priceCents,category:row.category,desc:row.desc||'',
    imageUrl:row.imageUrl,detailImageUrls:(row.detailImageUrls||[]).slice(),
    isRecommend:row.isRecommend===true,addonEnabled:row.addonEnabled===true,
    addonPriceCents:row.addonPriceCents==null?null:row.addonPriceCents,specConfig:normalizeSpec(row.specConfig)
  };
}
function planBatch(rows,change) {
  if (!rows.length || rows.length>BATCH_LIMIT) throw new Error('每次请选择 1 至 50 件商品');
  const jobs=[];
  for (const row of rows) {
    const base={goodsId:row.goodsId,expectedVersion:row.version};
    if (change.type==='on'||change.type==='off') {
      const status=change.type==='on'?1:0;
      if (row.status!==status) jobs.push({...base,action:'setStatus',status});
      continue;
    }
    const product=writableProduct(row);
    const before=JSON.stringify(product);
    if (change.type==='price') {
      product.priceCents=parsePrice(change.value);
      if (product.addonPriceCents!==null && product.addonPriceCents>=product.priceCents) throw new Error('「'+row.name+'」基础价须高于加价购价格');
    } else if (change.type==='category') {
      if (!CATEGORIES.some(c=>c.id===change.value)) throw new Error('请选择分类');
      product.category=change.value;
    } else if (change.type==='spec') {
      const spec=product.specConfig;
      if (change.scope==='double') {
        if (spec.filling2) continue;
        spec.filling2=spec.filling.slice();
      } else {
        const template=normalizeSpec(change.source);
        if (!template.filling2) template.filling2=template.filling.slice();
        if (['size','all'].includes(change.scope) && change.sourcePriceCents!==undefined) {
          if (!Number.isSafeInteger(change.sourcePriceCents) || change.sourcePriceCents<0) throw new Error('请检查来源商品的售价');
          product.priceCents=change.sourcePriceCents;
          if (product.addonPriceCents!==null && product.addonPriceCents>=product.priceCents) throw new Error('「'+row.name+'」最低售价须高于加价购价格');
        }
        if (change.scope==='size') spec.size=template.size;
        else if (change.scope==='layers') {
          spec.filling=template.filling;
          spec.filling2=template.filling2;
        } else if (change.scope==='all') product.specConfig=template;
        else throw new Error('请选择需要同步的规格');
      }
    } else throw new Error('请选择批量操作');
    if (before!==JSON.stringify(product)) jobs.push({...base,action:'update',product});
  }
  if (!jobs.length) throw new Error('所选商品已符合设置，无需修改');
  return jobs;
}
module.exports={groupSources,sizePreview,CATEGORIES,BATCH_LIMIT,scopes,cakeSpec,summary,planBatch,writableProduct};
