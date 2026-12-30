'use strict';
const { callCloud } = require('./cloud');

const { isSameSpec, SPEC_KEYS, LAYERED_KEYS, formatSpecLines } = require('../utils/goods-spec');

const MAX_QUANTITY = 99;

function parseSpec(value) {
  if (typeof value !== 'string') return value;
  const parts = value.split(' · ');
  const keys = parts.length === LAYERED_KEYS.length ? LAYERED_KEYS : SPEC_KEYS;
  if (keys === LAYERED_KEYS) {
    if (!parts[1].startsWith('上层：') || !parts[2].startsWith('下层：')) return null;
    parts[1] = parts[1].slice(3);
    parts[2] = parts[2].slice(3);
  }
  if (parts.length !== keys.length || parts.some(part => !part.trim())) return null;
  return keys.reduce((spec, key, index) => {
    spec[key] = parts[index];
    return spec;
  }, {});
}

function isCartId(id) {
  return typeof id === 'string' && id.trim() !== '' && !id.includes(',');
}

// 旧记录仅有元价格。缺失价格不能当作免费商品。
function subtotalCents(items) {
  let total = 0;
  for (const item of items) {
    let cents = item.priceCents;
    if (cents == null && (typeof item.price === 'number' || typeof item.price === 'string' && /^\d+(?:\.\d{1,2})?$/.test(item.price))) {
      cents = Math.round(Number(item.price) * 100);
    }
    if (!Number.isSafeInteger(cents) || cents < 0 || !Number.isInteger(item.quantity) ||
        item.quantity < 1 || item.quantity > MAX_QUANTITY) return null;
    total += cents * item.quantity;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

function list(client = wx) {
  return callCloud(client, 'getCartList', {});
}

function rows(response) {
  const result = response && response.result;
  if (!result || result.success !== true || !Array.isArray(result.data)) {
    throw new Error('购物车读取失败');
  }
  return result.data;
}

function withImages(items, client) {
  const fileList = Array.from(new Set(items.map(item => item.imageUrl)
    .filter(url => typeof url === 'string' && url.startsWith('cloud://'))));
  const render = urls => items.map(item => {
    const spec = item.specData || parseSpec(item.spec);
    const lines = spec ? formatSpecLines(spec) : null;
    return {
      ...item,
      displayUrl: urls.get(item.imageUrl) || item.imageUrl || '',
      coreSpec: lines ? lines.core : (typeof item.spec === 'string' ? item.spec : ''),
      extraSpec: lines ? lines.extra : ''
    };
  });
  if (!fileList.length || typeof client.cloud.getTempFileURL !== 'function') return render(new Map());
  return new Promise(resolve => {
    client.cloud.getTempFileURL({
      fileList,
      success(result) {
        const urls = new Map();
        for (const file of (result && Array.isArray(result.fileList) ? result.fileList : [])) {
          if (file && file.status === 0) urls.set(file.fileID, file.tempFileURL);
        }
        resolve(urls);
      },
      fail() { resolve(new Map()); }
    });
  }).then(render);
}

function loadItems(client = wx) {
  return list(client).then(response => withImages(rows(response), client));
}

function loadRecommendations(client = wx, scene) {
  return callCloud(client, 'getRecommendGoods', scene === 'cart' ? { scene } : undefined)
    .then(response => withImages(rows(response), client));
}

async function sync(data, client = wx) {
  const response = await callCloud(client, 'syncCart', data);
  const result = response && response.result;
  if (!result || result.success !== true) {
    const error = new Error(result && result.errMsg || '购物车更新失败');
    error.code = result && result.code;
    throw error;
  }
  return result;
}

// 旧版写入可能成功但没有返回 ID。只允许读回一次，禁止重放加购。
async function resolveCartItemId(result, goodsId, spec, client = wx) {
  const id = result && result.data && result.data.cartItemId;
  if (isCartId(id)) return id;
  const unresolved = new Error('商品已加入购物车，请从购物车继续结算');
  unresolved.code = 'CART_ITEM_UNRESOLVED';
  let items;
  try {
    items = rows(await list(client));
  } catch (_) {
    throw unresolved;
  }
  const matches = items.filter(item => item && item.goodsId === goodsId &&
    isSameSpec(item.specData || parseSpec(item.spec), spec));
  if (matches.length !== 1 || !isCartId(matches[0]._id)) throw unresolved;
  return matches[0]._id;
}

module.exports = { MAX_QUANTITY, isCartId, subtotalCents, list, loadItems, loadRecommendations, parseSpec, sync, resolveCartItemId };
