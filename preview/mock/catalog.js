'use strict';

const { specKeysFor, PRICED_SPEC_KEYS, normalizeSpecOptions } = require('../../miniprogram/utils/goods-spec');
const { defaultPairings, normalizePairings } = require('../../miniprogram/utils/cart-pairings');

const fields = ['name', 'priceCents', 'imageUrl', 'detailImageUrls', 'category', 'desc',
  'isRecommend', 'addonEnabled', 'addonPriceCents', 'specConfig'];
const ok = data => ({ success: true, data: JSON.parse(JSON.stringify(data)) });
const fail = (code, errMsg) => ({ success: false, code, errMsg });

function isImage(value) {
  return typeof value === 'string' && (
    /^\/image\/[\w/\u4e00-\u9fff-]+\.(?:jpe?g|png|webp)$/i.test(value) ||
    /^cloud:\/\/(?:preview\/|local-preview\.sugar-half-mp\/product-images\/)[\w/-]+\.(?:jpe?g|png|webp)$/i.test(value) ||
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)
  );
}

function clean(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return Array.from(text).length > max || /[\u0000-\u001f\u007f]/.test(text) ? null : text;
}

function validate(input) {
  if (!input || typeof input !== 'object' || fields.some(key => !Object.prototype.hasOwnProperty.call(input, key)) ||
      Object.keys(input).some(key => !fields.includes(key))) return fail('INVALID_PRODUCT', '商品字段不完整或包含不可写字段');
  const name = clean(input.name, 60);
  const desc = clean(input.desc, 500);
  const category = clean(input.category, 40);
  if (!name || desc === null || !category || !/^[A-Za-z0-9_-]+$/.test(category) ||
      typeof input.isRecommend !== 'boolean' || typeof input.addonEnabled !== 'boolean') {
    return fail('INVALID_PRODUCT', '请检查商品名称、分类及描述');
  }
  const { priceCents, addonPriceCents, imageUrl, detailImageUrls } = input;
  if (!Number.isSafeInteger(priceCents) || priceCents < 0 || priceCents > 10000000 ||
      (addonPriceCents !== null && (!Number.isSafeInteger(addonPriceCents) || addonPriceCents < 0 || addonPriceCents >= priceCents)) ||
      (input.addonEnabled && addonPriceCents === null)) return fail('INVALID_PRICE', '请检查商品价格和加价购价格');
  if (!isImage(imageUrl) || !Array.isArray(detailImageUrls) || detailImageUrls.length > 2 ||
      !detailImageUrls.every(isImage) || new Set([imageUrl, ...detailImageUrls]).size !== detailImageUrls.length + 1) {
    return fail('INVALID_IMAGE', '请提供一张主图和最多两张不重复的详情图');
  }
  const options = normalizeSpecOptions(input.specConfig);
  const specConfig = {};
  for (const key of specKeysFor(input.specConfig)) {
    const names = options[key].map(option => clean(option.name, 40));
    if (!names.length || names.length > 30 || names.some(value => !value) || new Set(names).size !== names.length) {
      return fail('INVALID_SPEC', '请检查规格选项及重复名称');
    }
    if (options[key].some(option => option.priceDeltaCents > 1000000)) return fail('INVALID_PRICE', '规格加价过高');
    specConfig[key] = PRICED_SPEC_KEYS.includes(key)
      ? names.map((name, index) => ({ name, priceDeltaCents: options[key][index].priceDeltaCents }))
      : names;
  }
  return ok({ ...input, name, category, desc, specConfig, price: priceCents / 100, searchText: (name + ' ' + desc).toLowerCase() });
}

function list(products, { status, category = '', keyword = '', cursor, pageSize = 20 }) {
  if (typeof category !== 'string' || !/^[A-Za-z0-9_-]{0,40}$/.test(category) || ![undefined, null, '', 0, 1].includes(status) || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50 ||
      clean(keyword, 40) === null) return fail('INVALID_ARGUMENT', '请检查筛选条件');
  const query = keyword.trim().toLowerCase();
  const rows = products.filter(row => !row.archived && (!category || row.category===category) && (status == null || status === '' || status === row.status) &&
    (row.name + ' ' + row.desc).toLowerCase().includes(query))
    .sort((a, b) => b.updatedAt - a.updatedAt || b.goodsId.localeCompare(a.goodsId));
  const key = row => JSON.stringify([status, query, category, row.updatedAt, row.goodsId]);
  const start = cursor ? rows.findIndex(row => key(row) === cursor) + 1 : 0;
  if (cursor && !start) return fail('INVALID_CURSOR', '列表已更新，请刷新后重试');
  const items = rows.slice(start, start + pageSize);
  const hasMore = start + items.length < rows.length;
  return ok({ items, hasMore, nextCursor: hasMore ? key(items[items.length - 1]) : null });
}

function readPairings(state, products) {
  const { version, config } = state || { version: 0, config: defaultPairings() };
  const ids = new Set(config.rules.map(rule => rule.goodsId));
  const names = Object.fromEntries(products.filter(p => ids.has(p.goodsId) && p.status === 1 && !p.archived)
    .map(p => [p.goodsId, p.name]));
  return { version, config: normalizePairings(config), names };
}

function updatePairings(state, products, value, expectedVersion) {
  const current = readPairings(state, products);
  if (current.version !== expectedVersion) {
    throw Object.assign(new Error('推荐设置已更新，请重新加载'), { code: 'VERSION_CONFLICT' });
  }
  let config;
  try { config = normalizePairings(value); }
  catch (error) { throw Object.assign(error, { code: 'INVALID_ARGUMENT' }); }
  for (const { goodsId, category } of config.rules) {
    if (!current.config.rules.some(rule => rule.goodsId === goodsId && rule.category === category) &&
        !products.some(row => row.goodsId === goodsId && row.status === 1 && !row.archived)) {
      throw Object.assign(new Error('搭配商品已下架或不存在，请重新选择'), { code: 'GOODS_UNAVAILABLE' });
    }
  }
  return { version: current.version + 1, config };
}

// Only the merchant preview injects this adapter. The storefront reads the same array.
function createCatalog(products, now = Date.now) {
  let pairings;
  products.forEach((row, index) => {
    const goodsId = row.goodsId || row._id || 'goods-' + (index + 1);
    Object.assign(row, {
      goodsId, _id: goodsId, version: row.version ?? 1, priceCents: row.priceCents ?? Math.round(row.price * 100),
      detailImageUrls: row.detailImageUrls || [], desc: row.desc || '', isRecommend: row.isRecommend === true,
      addonEnabled: row.addonEnabled === true, addonPriceCents: row.addonPriceCents ?? null
    });
  });
  return function catalog(data = {}) {
    const { action, goodsId, status, expectedVersion } = data;
    if (action === 'getPairings') return ok(readPairings(pairings, products));
    if (action === 'savePairings') {
      try {
        pairings = updatePairings(pairings, products, data.config, expectedVersion);
        return ok(readPairings(pairings, products));
      } catch (error) { return fail(error.code, error.message); }
    }
    if (action === 'list') return list(products, data);
    if (action === 'batch') {
      const {jobs}=data;
      if (!Array.isArray(jobs) || !jobs.length || jobs.length>50 ||
          !jobs.every(job=>job && (job.action==='setStatus'||job.action==='update')) ||
          new Set(jobs.map(job=>job.goodsId)).size!==jobs.length) return fail('INVALID_ARGUMENT','批量修改无效');
      const copy=JSON.parse(JSON.stringify(products));
      const apply=createCatalog(copy,now);
      for (const job of jobs) {
        const result=apply(job);
        if (!result.success) return result;
      }
      products.splice(0,products.length,...copy);
      return ok({count:jobs.length});
    }
    if (action === 'create') {
      const result = validate(data.product);
      if (!result.success) return result;
      const at = now();
      let next = products.length + 1;
      while (products.some(row => row.goodsId === 'goods-' + next)) next++;
      const id = 'goods-' + next;
      products.push({ ...result.data, goodsId: id, _id: id, status: 0, version: 1, buyCount: 0, createdAt: at, updatedAt: at });
      return ok({ goodsId: id, status: 0, version: 1 });
    }
    if (!['get', 'update', 'setStatus'].includes(action) || !clean(goodsId, 64)) return fail('INVALID_ARGUMENT', '商品管理操作无效');
    const row = products.find(item => !item.archived && item.goodsId === goodsId);
    if (!row) return fail('GOODS_NOT_FOUND', '商品不存在');
    if (action === 'get') return ok({ product: row });
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return fail('INVALID_ARGUMENT', '商品版本无效');
    if (expectedVersion !== row.version) return fail('VERSION_CONFLICT', '商品已被修改，请刷新后重试');
    if (action === 'update') {
      const result = validate(data.product);
      if (!result.success) return result;
      Object.assign(row, result.data);
    } else {
      if (status !== 0 && status !== 1) return fail('INVALID_ARGUMENT', '商品状态无效');
      if (status === 1 && !validate(Object.fromEntries(fields.map(key => [key, row[key]]))).success) {
        return fail('PRODUCT_NOT_PUBLISHABLE', '商品信息不完整，暂不能上架');
      }
      row.status = status;
    }
    row.version++;
    row.updatedAt = now();
    return ok({ goodsId, status: row.status, version: row.version });
  };
}

module.exports = { createCatalog, readPairings, updatePairings };
