'use strict';

const { cakeSpec } = require('../../utils/catalog-maintenance');

const attributes=require('../../utils/attribute-groups');
const {minimumYuan,yuanToCents}=attributes;

const SECTIONS = Object.freeze([
  { key: 'size', label: '尺寸 / 份量', priced: true },
  { key: 'filling', label: '上层夹馅', priced: false }, { key: 'filling2', label: '下层夹馅', priced: false },
  { key: 'card', label: '插牌 / 生日帽', priced: false }, { key: 'candle', label: '蜡烛', priced: false },
  { key: 'mention', label: '贺卡', priced: false }, { key: 'packaging', label: '包装', priced: true },
  { key: 'cream', label: '奶油加量', priced: true }
]);

function defaultForm() {
  return {
    name: '', priceYuan: '', imageUrl: '', detailImageUrls: [], category: 'birthday',
    desc: '', isRecommend: false, addonEnabled: false, addonPriceYuan: '',
    ...specForm({
      ...cakeSpec(), size: [{ name: '标准', priceDeltaCents: 0 }],
      packaging: [{ name: '标准包装', priceDeltaCents: 0 }], cream: [{ name: '标准', priceDeltaCents: 0 }]
    })
  };
}

function optionPriceYuan(option,baseCents) {
  if (!option || baseCents===null) return '';
  const cents=option.priceDeltaCents==null ? yuanToCents(option.price) : option.priceDeltaCents;
  return Number.isSafeInteger(cents) && cents>=0 && Number.isSafeInteger(baseCents+cents)
    ? ((baseCents+cents)/100).toFixed(2) : '';
}
function specForm(raw, baseYuan='') {
  const storedSpecConfig = raw && typeof raw === 'object' ? raw : {};
  const hasLower = Object.prototype.hasOwnProperty.call(storedSpecConfig, 'filling2');
  const specConfig = {};
  SECTIONS.forEach(section => {
    const options = Array.isArray(storedSpecConfig[section.key]) ? storedSpecConfig[section.key] : [];
    specConfig[section.key] = options.map(option => section.priced
      ? { name: option && option.name || '', priceYuan: optionPriceYuan(option,section.key==='size'?yuanToCents(baseYuan):0) }
      : { name: typeof option === 'string' ? option : '', priceYuan: '' });
  });
  // 为旧商品生成独立的下层草稿，保存前不更改原记录。
  if (!hasLower) specConfig.filling2=copyUpper(specConfig);
  return { doubleLayer:true, specConfig, priceYuan:minimumYuan(specConfig.size) };
}

function copyUpper(specConfig) {
  return specConfig.filling.map(option => ({ ...option }));
}

function copyForm(source) {
  const form = toForm(source);
  form.name = Array.from(form.name).slice(0, 57).join('') + ' 副本';
  form.isRecommend = false;
  return form;
}

function toForm(product) {
  const form = {};
  const priceYuan = Number.isSafeInteger(product.priceCents) && product.priceCents >= 0
    ? (product.priceCents / 100).toFixed(2)
    : '';
  Object.assign(form, {
    name: product.name || '', priceYuan, imageUrl: product.imageUrl || '',
    detailImageUrls: Array.isArray(product.detailImageUrls) ? [...product.detailImageUrls] : [],
    category: product.category || '', desc: product.desc || '', isRecommend: product.isRecommend === true,
    addonEnabled: product.addonEnabled === true,
    addonPriceYuan: Number.isSafeInteger(product.addonPriceCents) ? (product.addonPriceCents / 100).toFixed(2) : ''
  });
  Object.assign(form, specForm(product.specConfig,priceYuan));
  return form;
}
function toProduct(form) {
  const name = String(form.name || '').trim();
  if (!name) throw new Error('请填写商品名称');
  const category = String(form.category || '').trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(category)) throw new Error('请检查商品分类编号');
  const desc = String(form.desc || '').trim();
  if (/[\u0000-\u001f\u007f]/.test(desc)) throw new Error('商品描述请使用单行文字');
  if (!form.imageUrl) throw new Error('请上传一张商品主图');
  const addonPriceCents = form.addonEnabled ? yuanToCents(form.addonPriceYuan) : null;
  const specConfig = {};
  let priceCents;
  SECTIONS.forEach(section => {
    const label = section.label;
    function invalid(message) {
      throw Object.assign(new Error(label + message), { section: section.key });
    }
    const options = form.specConfig[section.key] || [];
    if (!options.length) invalid('至少需要一个选项');
    if (options.length > 30) invalid('最多添加 30 项');
    const names = new Set();
    specConfig[section.key] = options.map(option => {
      const name = String(option.name || '').trim();
      if (!name) invalid('存在空选项');
      if (Array.from(name).length > 40 || /[\u0000-\u001f\u007f]/.test(name)) invalid('选项名称须在 40 字内且不能换行');
      if (names.has(name)) invalid('存在重复选项');
      names.add(name);
      if (!section.priced) return name;
      const input=section.key==='size' && options.length===1 && option.priceYuan==='' ? form.priceYuan : option.priceYuan;
      const cents=yuanToCents(input);
      if (section.key==='size') {
        if (cents===null || cents>10000000) invalid('「'+name+'」售价须为 0 至 100000 元，最多两位小数');
        return {name,cents};
      }
      if (cents===null || cents>1000000) invalid('加价无效');
      return {name,priceDeltaCents:cents};
    });
    // 商家只填各尺寸的实际售价。对外沿用原计价合同，保持尺寸顺序和已保存商品兼容。
    if (section.key==='size') {
      priceCents=Math.min(...specConfig.size.map(item=>item.cents));
      specConfig.size=specConfig.size.map(({name,cents})=>{
        if (cents-priceCents>1000000) invalid('最高与最低售价相差不能超过 1 万元');
        return {name,priceDeltaCents:cents-priceCents};
      });
    }
  });
  if (form.addonEnabled && (addonPriceCents===null || addonPriceCents>=priceCents)) throw new Error('加价购价格必须低于最低尺寸售价');
  return { name, priceCents, imageUrl: form.imageUrl, detailImageUrls: form.detailImageUrls, category, desc, isRecommend: form.isRecommend,
    addonEnabled: form.addonEnabled === true, addonPriceCents, specConfig };
}

module.exports = { attributes, minimumYuan, SECTIONS, defaultForm, toForm, toProduct, yuanToCents, specForm, copyUpper, copyForm };
