'use strict';

const cloud = require('wx-server-sdk');
const {
  BusinessError,
  MAX_QUANTITY,
  trustedCartSnapshot,
  validateId
} = require('./core');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

async function getGoods(goodsId) {
  try {
    const result = await db.collection('goods').doc(goodsId).get();
    const goods = result.data;
    return goods && goods.status === 1 ? { ...goods, _id: goodsId } : null;
  } catch (_) {
    return null;
  }
}

async function getOwnedCartItem(openid, cartItemId) {
  const result = await db.collection('cart')
    .where({ _id: cartItemId, _openid: openid })
    .limit(1)
    .get();
  return result.data && result.data[0] ? result.data[0] : null;
}

async function removeOwnedCartItem(openid, cartItemId) {
  const owned = await getOwnedCartItem(openid, cartItemId);
  if (!owned) {
    throw new BusinessError('FORBIDDEN', '无权删除该购物车商品');
  }
  await db.collection('cart').doc(owned._id).remove();
}

async function updateOwnedCartItem(openid, requestedItem) {
  const cartItemId = validateId(requestedItem._id, '购物车记录');
  const current = await getOwnedCartItem(openid, cartItemId);
  if (!current) {
    throw new BusinessError('FORBIDDEN', '无权修改该购物车商品');
  }

  const goods = await getGoods(current.goodsId);
  if (!goods) {
    throw new BusinessError('GOODS_OFF_SHELF', '商品已下架或不存在');
  }

  const snapshot = trustedCartSnapshot(
    goods,
    requestedItem.specData || requestedItem.spec || current.spec || current.specText,
    requestedItem.quantity
  );
  await db.collection('cart').doc(current._id).update({
    data: { ...snapshot, updatedAt: Date.now() }
  });
  return current._id;
}

async function addCartItem(openid, requestedItem) {
  const goodsId = validateId(requestedItem.goodsId, '商品');
  const goods = await getGoods(goodsId);
  if (!goods) {
    throw new BusinessError('GOODS_OFF_SHELF', '商品已下架或不存在');
  }

  const snapshot = trustedCartSnapshot(
    goods,
    requestedItem.specData || requestedItem.spec,
    requestedItem.quantity
  );
  const existingResult = await db.collection('cart').where({
    _openid: openid,
    goodsId,
    specKey: snapshot.specKey
  }).limit(1).get();
  const existing = existingResult.data && existingResult.data[0];

  if (existing) {
    const quantity = existing.quantity + snapshot.quantity;
    if (quantity > MAX_QUANTITY) {
      throw new BusinessError('INVALID_QUANTITY', `同款商品最多购买 ${MAX_QUANTITY} 件`);
    }
    await db.collection('cart').doc(existing._id).update({
      data: { ...snapshot, quantity, updatedAt: Date.now() }
    });
    return existing._id;
  }

  const now = Date.now();
  const created = await db.collection('cart').add({
    data: { _openid: openid, ...snapshot, createdAt: now, updatedAt: now }
  });
  return created._id;
}

exports.main = async event => {
  const startedAt = Date.now();
  try {
    const openid = cloud.getWXContext().OPENID;
    if (!openid) {
      return { success: false, code: 'UNAUTHENTICATED', errMsg: '无法获取用户身份' };
    }

    const hasDelete = Boolean(event && event.deleteId !== undefined);
    const hasItems = Boolean(event && event.items !== undefined);
    if (Number(hasDelete) + Number(hasItems) !== 1) {
      throw new BusinessError('INVALID_ARGUMENT', '每次请求必须且只能执行一种购物车操作');
    }

    let data;
    if (hasDelete) {
      await removeOwnedCartItem(openid, validateId(event.deleteId, '购物车记录'));
    }

    if (hasItems) {
      if (!Array.isArray(event.items) || event.items.length !== 1) {
        throw new BusinessError('INVALID_ARGUMENT', '每次只能同步一件购物车商品');
      }
      for (const item of event.items) {
        if (!item || typeof item !== 'object') {
          throw new BusinessError('INVALID_ARGUMENT', '购物车商品无效');
        }
        if (item._id) {
          data = { cartItemId: await updateOwnedCartItem(openid, item) };
        } else {
          data = { cartItemId: await addCartItem(openid, item) };
        }
      }
    }

    console.log('[云函数] [syncCart] success', { durationMs: Date.now() - startedAt });
    return data ? { success: true, data } : { success: true };
  } catch (error) {
    const code = error instanceof BusinessError ? error.code : 'INTERNAL_ERROR';
    console.error('[云函数] [syncCart] failed', { code, durationMs: Date.now() - startedAt });
    return {
      success: false,
      code,
      errMsg: error instanceof BusinessError ? error.message : '购物车同步失败，请稍后重试'
    };
  }
};

exports._test = {
  addCartItem,
  getOwnedCartItem,
  removeOwnedCartItem,
  updateOwnedCartItem
};
