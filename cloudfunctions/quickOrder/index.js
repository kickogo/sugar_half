'use strict';

const crypto = require('crypto');
const cloud = require('wx-server-sdk');
const {
  BusinessError,
  pricedOrderItem,
  validateId,
  validateRequestId
} = require('./core');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const command = db.command;

function orderDocumentId(openid, requestId) {
  const digest = crypto.createHash('sha256').update(`${openid}:${requestId}`).digest('hex');
  return `ord_${digest.slice(0, 24)}`;
}

async function getDocument(collectionName, id) {
  try {
    const result = await db.collection(collectionName).doc(id).get();
    return result.data || null;
  } catch (_) {
    return null;
  }
}

async function loadOwnedCartItem(source, openid, cartItemId) {
  try {
    const result = await source.collection('cart').doc(cartItemId).get();
    const item = result.data;
    return item && item._openid === openid ? item : null;
  } catch (_) {
    return null;
  }
}

async function buildOrderItems(source, openid, cartItemIds) {
  const items = [];
  for (const rawId of cartItemIds) {
    const cartItemId = validateId(rawId, '购物车记录');
    const cartItem = await loadOwnedCartItem(source, openid, cartItemId);
    if (!cartItem) {
      throw new BusinessError('FORBIDDEN', '购物车商品不存在或无权结算');
    }
    let goods;
    try {
      const goodsResult = await source.collection('goods').doc(cartItem.goodsId).get();
      goods = goodsResult.data;
    } catch (_) {
      goods = null;
    }
    if (!goods || goods.status !== 1) {
      throw new BusinessError('GOODS_OFF_SHELF', '商品已下架或不存在');
    }
    items.push({
      cartItemId,
      ...pricedOrderItem(
        { ...goods, _id: cartItem.goodsId },
        cartItem.spec || cartItem.specText,
        cartItem.quantity
      )
    });
  }
  return items;
}

async function commitOrder({ orderId, openid, requestId, cartItemIds }) {
  const transaction = await db.startTransaction();
  try {
    const existing = await transaction.collection('orders').doc(orderId).get().catch(() => ({ data: null }));
    if (existing.data) {
      await transaction.rollback();
      return { order: existing.data, idempotentReplay: true };
    }

    const items = await buildOrderItems(transaction, openid, cartItemIds);
    const totalPriceCents = items.reduce(
      (sum, item) => sum + item.unitPriceCents * item.quantity,
      0
    );
    const now = Date.now();
    const order = {
      _openid: openid,
      requestId,
      items: items.map(({ cartItemId, ...item }) => item),
      totalPriceCents,
      totalPrice: totalPriceCents / 100,
      fulfillmentType: 'STORE_PICKUP',
      address: {},
      phone: '',
      status: 'PENDING_PAY',
      createdAt: now,
      updatedAt: now
    };

    await transaction.collection('orders').doc(orderId).set({ data: order });
    for (const item of items) {
      await transaction.collection('goods').doc(item.goodsId).update({
        data: { buyCount: command.inc(item.quantity), updatedAt: now }
      });
      await transaction.collection('cart').doc(item.cartItemId).remove();
    }
    await transaction.commit();
    return { order, idempotentReplay: false };
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

exports.main = async event => {
  const startedAt = Date.now();
  let orderId;
  try {
    const openid = cloud.getWXContext().OPENID;
    if (!openid) {
      return { success: false, code: 'UNAUTHENTICATED', errMsg: '无法获取用户身份' };
    }

    const requestId = validateRequestId(event && event.requestId);
    const fulfillmentType = (event && event.fulfillmentType) || 'STORE_PICKUP';
    if (fulfillmentType !== 'STORE_PICKUP') {
      throw new BusinessError('INVALID_FULFILLMENT', '当前仅支持到店自提');
    }
    const cartItemIds = event && event.cartItemIds;
    if (!Array.isArray(cartItemIds) || cartItemIds.length < 1 || cartItemIds.length > 20) {
      throw new BusinessError('INVALID_ARGUMENT', '请选择 1-20 项购物车商品');
    }
    if (new Set(cartItemIds).size !== cartItemIds.length) {
      throw new BusinessError('INVALID_ARGUMENT', '购物车商品不能重复');
    }

    orderId = orderDocumentId(openid, requestId);
    const existing = await getDocument('orders', orderId);
    if (existing && existing._openid === openid) {
      return {
        success: true,
        data: {
          orderId,
          items: existing.items,
          totalPrice: existing.totalPrice,
          totalPriceCents: existing.totalPriceCents,
          idempotentReplay: true
        }
      };
    }

    const committed = await commitOrder({ orderId, openid, requestId, cartItemIds });
    const order = committed.order;

    console.log('[云函数] [quickOrder] success', {
      orderId,
      itemCount: order.items.length,
      durationMs: Date.now() - startedAt
    });
    return {
      success: true,
      data: {
        orderId,
        items: order.items,
        totalPrice: order.totalPrice,
        totalPriceCents: order.totalPriceCents,
        idempotentReplay: committed.idempotentReplay
      }
    };
  } catch (error) {
    // A concurrent transaction using the same deterministic order ID may win
    // after our initial lookup. Recover the committed order instead of turning
    // a safe idempotent retry into a user-visible failure.
    if (orderId && !(error instanceof BusinessError)) {
      const openid = cloud.getWXContext().OPENID;
      const existing = await getDocument('orders', orderId);
      if (existing && existing._openid === openid) {
        return {
          success: true,
          data: {
            orderId,
            items: existing.items,
            totalPrice: existing.totalPrice,
            totalPriceCents: existing.totalPriceCents,
            idempotentReplay: true
          }
        };
      }
    }
    const code = error instanceof BusinessError ? error.code : 'INTERNAL_ERROR';
    console.error('[云函数] [quickOrder] failed', { code, durationMs: Date.now() - startedAt });
    return {
      success: false,
      code,
      errMsg: error instanceof BusinessError ? error.message : '订单创建失败，请稍后重试'
    };
  }
};

exports._test = { buildOrderItems, commitOrder, loadOwnedCartItem, orderDocumentId };
