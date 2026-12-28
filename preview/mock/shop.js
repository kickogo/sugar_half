'use strict';

const {
  SPEC_KEYS, calculatePriceCents, defaultSpec, formatMoney, isSameSpec, normalizeSpecOptions
} = require('../../miniprogram/utils/goods-spec');

const HOUR = 3600000;
const store = { name: '木渎花样城店', address: '苏州市吴中区木渎镇花样城', timezone: 'Asia/Shanghai' };
const storeConfigVersion = 1;
const capabilities = {
  paymentMode: 'test', paymentAvailable: true, testPayment: true, testNotification: true,
  deliveryAvailable: true, testDistance: true
};
const rules = { hours: '09:00-21:00', minAdvanceHours: 24, deliveryRateCentsPerStartedKm: 300 };
const route = {
  distanceMeters: 3200, roundedKilometers: 4, deliveryFeeCents: 4 * rules.deliveryRateCentsPerStartedKm,
  provider: 'test-fixture', mode: 'DRIVING', testMode: true
};

// Clone at the simulated cloud boundary so pages cannot edit the in-memory records.
function ok(data) { return { success: true, data: JSON.parse(JSON.stringify(data)) }; }
function fail(code, errMsg) { return { success: false, code, errMsg }; }

function page(rows, key, { pageSize = key === 'orders' ? 10 : 20, cursor }) {
  const id = item => key === 'orders' ? item._id : item.goodsId;
  const start = cursor ? rows.findIndex(row => id(row) === cursor) + 1 : 0;
  if ((cursor && !start) || !Number.isInteger(pageSize) || pageSize < 1) {
    return fail('INVALID_QUERY', '请刷新后重试');
  }
  const items = rows.slice(start, start + pageSize);
  const hasMore = start + items.length < rows.length;
  return ok({ [key]: items, hasMore, nextCursor: hasMore ? id(items[items.length - 1]) : null });
}

function productOf(row, index) {
  const options = normalizeSpecOptions(row.specConfig);
  return {
    ...row, goodsId: row.goodsId || row._id || 'goods-' + (index + 1),
    price: row.priceCents / 100, priceText: formatMoney(row.priceCents),
    specConfig: SPEC_KEYS.every(key => options[key].length) ? row.specConfig : null
  };
}

// Hourly slots in store time, regardless of the browser's time zone.
function slotsAt(time) {
  const slots = [];
  let startAt = (Math.ceil(time / HOUR) + rules.minAdvanceHours) * HOUR;
  for (; slots.length < 14 * 12; startAt += HOUR) {
    const local = new Date(startAt + 8 * HOUR);
    const hour = local.getUTCHours();
    if (hour < 9 || hour >= 21) continue;
    const iso = local.toISOString().slice(0, 16);
    slots.push({
      id: iso + '+08:00', startAt, endAt: startAt + HOUR, timezone: store.timezone,
      label: iso.replace('T', ' ') + '-' + (hour + 1) + ':00'
    });
  }
  return slots;
}

function addressError(address) {
  if (!address || !['name', 'province', 'city', 'district', 'detail'].every(key =>
    typeof address[key] === 'string' && address[key].trim())) {
    return fail('INVALID_ADDRESS', '请填写完整配送地址');
  }
  if (!/^1[3-9]\d{9}$/.test(address.phone)) return fail('INVALID_PHONE', '请输入有效的中国大陆手机号');
  return null;
}

function transition(order, to, at) {
  const eventId = order._id + '-' + order.statusHistory.length;
  order.statusHistory.push({ eventId, from: order.status || null, to, at });
  order.status = to;
  order.allowedActions = to === 'PENDING_PAY' ? ['startPayment', 'cancel'] : to === 'PAID' ? ['requestRefund'] : [];
}

function makeOrder(id, rows, scheduleSlot, addressSnapshot, createdAt) {
  const items = rows.map(({ goodsId, name, spec, specData, priceCents, price, quantity, imageUrl }) => ({
    goodsId, name, spec: specData, specText: spec, unitPriceCents: priceCents, unitPrice: price, quantity, imageUrl
  }));
  const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const deliveryFeeCents = addressSnapshot ? route.deliveryFeeCents : 0;
  const order = {
    _id: id, createdAt, items, subtotalCents, deliveryFeeCents, totalPriceCents: subtotalCents + deliveryFeeCents,
    fulfillmentType: addressSnapshot ? 'DELIVERY' : 'STORE_PICKUP', scheduleSlot, storeSnapshot: store,
    addressSnapshot, routeSnapshot: addressSnapshot ? route : null, paymentMode: 'test',
    statusHistory: [], refundStatus: 'NONE'
  };
  transition(order, 'PENDING_PAY', createdAt);
  return order;
}

function createShop({ goods, now = Date.now, club }) {
  const catalog = goods.map(productOf).filter(row => row.status === 1);
  const products = new Map(catalog.map(item => [item.goodsId, item]));
  const cart = new Map();
  const orders = [];
  const checkoutRequests = new Map();
  const refunds = new Map();
  const quotedAddresses = new Map();
  let cartSequence = 0;

  function syncCart({ items, deleteId }) {
    if (deleteId !== undefined && items === undefined) {
      return cart.delete(deleteId) ? ok({}) : fail('CART_ITEM_NOT_FOUND', '购物车商品已移除');
    }
    if (deleteId !== undefined || !Array.isArray(items) || items.length !== 1 || !items[0]) {
      return fail('INVALID_ARGUMENT', '每次只能同步一件购物车商品');
    }
    const item = items[0];
    const current = cart.get(item._id);
    if (item._id && !current) return fail('CART_ITEM_NOT_FOUND', '购物车商品已移除');
    const product = products.get(current ? current.goodsId : item.goodsId);
    if (!product) return fail('GOODS_OFF_SHELF', '商品已下架或不存在');
    const { goodsId, name, imageUrl, specConfig, priceCents: basePriceCents } = product;
    const spec = item.specData || item.spec || (current && current.specData);
    const priceCents = calculatePriceCents(basePriceCents, spec, specConfig);
    if (!Number.isSafeInteger(priceCents)) return fail('INVALID_SPEC', '请选择完整有效的商品规格');
    const match = !current && [...cart.values()].find(row => row.goodsId === goodsId && isSameSpec(row.specData, spec));
    const quantity = item.quantity + (match ? match.quantity : 0);
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || quantity > 99) {
      return fail('INVALID_QUANTITY', '同款商品限购 1 到 99 件');
    }
    const existing = current || match;
    const cartItemId = existing ? existing._id : 'cart-' + (++cartSequence);
    cart.set(cartItemId, {
      _id: cartItemId, goodsId, name, imageUrl, specConfig, quantity, checked: false,
      spec: SPEC_KEYS.map(key => spec[key]).join(' · '), specData: { ...spec },
      priceCents, price: priceCents / 100, basePriceCents, currentBasePriceCents: basePriceCents
    });
    return ok({ cartItemId });
  }

  function checkout(data) {
    const { requestId, cartItemIds, fulfillmentType, scheduleSlot } = data;
    const quoting = club && data.action === 'club.quote';
    if (!quoting && !requestId) return fail('INVALID_REQUEST_ID', '结算请求标识无效');
    if (checkoutRequests.has(requestId)) return ok({ order: checkoutRequests.get(requestId), idempotentReplay: true });
    if (!Array.isArray(cartItemIds) || !cartItemIds.length || new Set(cartItemIds).size !== cartItemIds.length ||
        !cartItemIds.every(id => cart.has(id))) return fail('INVALID_CART', '购物车商品已变更，请返回刷新');
    if (!['STORE_PICKUP', 'DELIVERY'].includes(fulfillmentType)) return fail('INVALID_ARGUMENT', '请选择履约方式');
    const createdAt = now();
    const slot = scheduleSlot && slotsAt(createdAt).find(item => item.id === scheduleSlot.id);
    if (!quoting && !slot) return fail('INVALID_SLOT', '请重新选择预约时段');
    let address = null;
    if (fulfillmentType === 'DELIVERY') {
      // Checkout sends a saved address in full when quoting, then just its ID on submission.
      const selected = data.addressId ? quotedAddresses.get(data.addressId) : data.address;
      const error = addressError(selected);
      if (error) return error;
      address = { ...selected };
    }
    const order = makeOrder('order-' + (orders.length + 1), cartItemIds.map(id => cart.get(id)), slot, address, createdAt);
    if (club) {
      const result = club.price(order,data.club,quoting);
      if (quoting || !result.success) return result;
      order.club = result.data;
      order.totalPriceCents = result.data.totalPriceCents;
    }
    orders.unshift(order);
    checkoutRequests.set(requestId, order);
    cartItemIds.forEach(id => cart.delete(id));
    return ok({ order, idempotentReplay: false });
  }

  function orderService(data) {
    const { action, address, orderId } = data;
    if (action === 'getConfig') return ok({ store, storeConfigVersion, rules, capabilities:club ? {...capabilities,clubEnabled:true} : capabilities, slots: slotsAt(now()) });
    if (action === 'quote') {
      const error = addressError(address);
      if (error) return error;
      if (address._id) quotedAddresses.set(address._id, { ...address });
      return ok({ route, capabilities, storeConfigVersion });
    }
    if (action === 'create' || (club && action === 'club.quote')) return checkout(data);
    if (action === 'list') return page(orders, 'orders', data);

    const order = orders.find(item => item._id === orderId);
    if (!order) return fail('ORDER_NOT_FOUND', '未找到该订单');
    const canRequest = order.allowedActions.includes('requestRefund');
    const refund = refunds.get(orderId) || { status: 'NONE', canRequest };
    if (action === 'detail') return ok({ order, capabilities, refund, notifications: [] });
    if (action === 'refund.detail') return ok({ refund, canRequest });
    if (action === 'refund.request' && canRequest) {
      const requested = { status: 'REQUESTED', amountCents: order.totalPriceCents, requestedAt: now(), canRequest: false };
      if (club) club.freeze(order);
      refunds.set(orderId, requested);
      order.refundStatus = requested.status;
      order.allowedActions = [];
      return ok({ refund: requested });
    }
    if (action === 'operate' && data.orderAction === 'cancel' && order.status === 'PENDING_PAY') {
      if (club) club.cancel(order);
      transition(order, 'CANCELLED', now());
      return ok({ order });
    }
    // A local confirmation deliberately omits requestPayment parameters.
    if (action === 'payment.create' && order.status === 'PENDING_PAY') {
      if (club) club.pay(order);
      transition(order, 'PAID', now());
    }
    if ((action === 'payment.create' || action === 'payment.query') && order.status === 'PAID') {
      return ok({ orderId, attemptId: 'payment-' + orderId, state: 'CONFIRMED' });
    }
    return fail('INVALID_ORDER_TRANSITION', '当前订单状态不允许此操作');
  }

  const available = catalog.filter(item => item.specConfig && Number.isSafeInteger(item.priceCents) && item.priceCents >= 0);
  const seed = available[1] || available[0];
  if (seed) {
    syncCart({ items: [{ goodsId: seed.goodsId, quantity: 1, spec: defaultSpec(seed.specConfig) }] });
    const createdAt = now() - 7 * 24 * HOUR;
    const slot = slotsAt(createdAt)[0];
    const order = makeOrder('order-1', [...cart.values()], slot, null, createdAt);
    transition(order, 'PAID', createdAt + 60000);
    transition(order, 'BAKING', slot.startAt - 2 * HOUR);
    transition(order, 'READY_FOR_PICKUP', slot.startAt);
    transition(order, 'FINISHED', slot.startAt + HOUR / 2);
    orders.push(order);
  }

  const popular = [...catalog].sort((a, b) => b.buyCount - a.buyCount);
  return function shop(name, data = {}) {
    switch (name) {
      case 'getGoodsList': {
        const keyword = String(data.keyword || '').trim().toLowerCase();
        const rows = popular.filter(item => (!data.category || data.category === 'all' || item.category === data.category) &&
          (item.searchText || item.name).toLowerCase().includes(keyword));
        return page(rows, 'items', data);
      }
      case 'getGoodsDetail': {
        const product = products.get(data.goodsId);
        return product ? ok({ product }) : fail('GOODS_UNAVAILABLE', '商品已下架或不存在');
      }
      case 'getRecommendGoods':
        return ok([...popular].sort((a, b) => Number(b.isRecommend) - Number(a.isRecommend)).slice(0, 4));
      case 'getCartList': return ok([...cart.values()]);
      case 'syncCart': return syncCart(data);
      case 'orderService': return orderService(data);
      default: return fail('UNSUPPORTED', '本地预览不支持该操作');
    }
  };
}

module.exports = { createShop };
