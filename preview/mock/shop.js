'use strict';

const {
  specKeysFor, calculatePriceCents, defaultSpec, formatMoney, formatSpecLines, isSameSpec, normalizeSpecOptions
} = require('../../miniprogram/utils/goods-spec');
const { isAddonProduct, rankPairings } = require('../../miniprogram/utils/cart-pairings');

const HOUR = 3600000;
const store = { name: '木渎花样城店', address: '苏州市吴中区木渎镇花样城', timezone: 'Asia/Shanghai' };
const storeConfigVersion = 1;
const capabilities = {
  paymentMode: 'test', paymentAvailable: true, testPayment: true, testNotification: true,
  deliveryAvailable: true, testDistance: true
};
const rules = { hours: '09:00-21:00', minAdvanceHours: 24, pickupEnabled: true, deliveryRateCentsPerStartedKm: 300 };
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

const productId = (row, index) => row.goodsId || row._id || 'goods-' + (index + 1);
const onSale = row => row.status === 1 && !row.archived;

function productOf(row, index) {
  const options = normalizeSpecOptions(row.specConfig);
  return {
    ...row, goodsId: productId(row, index),
    price: row.priceCents / 100, priceText: formatMoney(row.priceCents),
    specConfig: specKeysFor(options).every(key => options[key].length) ? row.specConfig : null
  };
}

function specText(spec) {
  const { core, extra } = formatSpecLines(spec);
  return [core, extra].filter(Boolean).join(' · ');
}

function validAddon(product) {
  return Boolean(product && product.specConfig && isAddonProduct(product));
}

// 与推荐和结算服务相同，先读取前 20 款已开启活动的在售商品，再校验价格与规格。
function activeAddons(products) {
  return products.filter(row => row.addonEnabled === true).slice(0, 20).filter(validAddon);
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
  order.updatedAt = at;
  order.version = (order.version || 0) + 1;
  // The sample ticket is for practicing fulfillment only. Never add it to paid sales.
  if (to === 'PAID' && !order.demo) order.paidAt = at;
  if (to === 'FINISHED') order.finishedAt = at;
  order.allowedActions = to === 'PENDING_PAY' ? ['startPayment', 'cancel'] : to === 'PAID' ? ['requestRefund'] : [];
}

function makeOrder(id, rows, scheduleSlot, addressSnapshot, createdAt) {
  const items = rows.map(({ goodsId, name, spec, specData, priceCents, price, quantity, imageUrl, addon }) => ({
    goodsId, name, spec: specData, specText: spec, unitPriceCents: priceCents, unitPrice: price, quantity, imageUrl,
    ...(addon ? {addon: true} : {})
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

const staffStatuses = ['PENDING_PAY', 'PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED', 'CANCELLED'];

function staffOrder(order, detail = false) {
  const { _id, fulfillmentType, status, refundStatus, totalPriceCents, version, createdAt, updatedAt, scheduleSlot, items } = order;
  const first = items[0];
  const summary = {
    _id, orderId: _id, fulfillmentType, status, refundStatus, totalPriceCents, version, createdAt, updatedAt, scheduleSlot,
    fulfillmentPaused: Boolean(order.fulfillmentPaused) || ['REQUESTED', 'PROCESSING', 'FAILED', 'SUCCEEDED'].includes(refundStatus),
    itemSummary: (order.demo ? '演示单 · ' : '') + first.name + ' × ' + first.quantity + (items.length > 1 ? ' 等 ' + items.length + ' 件商品' : '')
  };
  if (!detail) return summary;
  const address = order.addressSnapshot;
  return {
    ...summary, items, store: { name: order.storeSnapshot.name, address: order.storeSnapshot.address },
    receiver: address ? {
      name: address.name, phone: address.phone,
      formattedAddress: [address.province, address.city, address.district, address.street, address.detail].filter(Boolean).join('')
    } : null
  };
}

function createShop({ goods, now = Date.now, club, orders = [], getPairings, staffEnabled = false }) {
  // Merchant edits can replace individual records or the whole contents of the shared array.
  const catalog = () => goods.map(productOf).filter(onSale);
  const popular = () => catalog().sort((a, b) => b.buyCount - a.buyCount);
  function published(id) {
    const index = goods.findIndex((row, i) => productId(row, i) === id && onSale(row));
    return index < 0 ? null : productOf(goods[index], index);
  }
  const cart = new Map();
  const checkoutRequests = new Map();
  const staffRequests = new Map();
  const refunds = new Map();
  const quotedAddresses = new Map();
  let cartSequence = 0;
  let sampleTicket;

  function staffOrderService(data) {
    const { action, orderId, requestId, expectedVersion } = data;
    if (action === 'staff.orderList') {
      const { status = '', pageSize = 20, cursor } = data;
      if ((status && !staffStatuses.includes(status)) || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
        return fail('INVALID_ARGUMENT', '请检查订单筛选条件');
      }
      if (sampleTicket && !cursor && !checkoutRequests.size) {
        const at = now();
        const example = makeOrder('demo-pickup', [sampleTicket], slotsAt(at)[0], null, at - 60000);
        example.demo = true;
        transition(example, 'PAID', at);
        orders.unshift(example);
        sampleTicket = null;
      }
      const rows = orders.filter(row => !status || row.status === status)
        .sort((a, b) => b.updatedAt - a.updatedAt || b._id.localeCompare(a._id));
      const key = row => JSON.stringify([status, row.updatedAt, row._id]);
      const start = cursor ? rows.findIndex(row => key(row) === cursor) + 1 : 0;
      if (cursor && !start) return fail('INVALID_CURSOR', '订单列表已更新，请刷新');
      const batch = rows.slice(start, start + pageSize);
      const hasMore = start + batch.length < rows.length;
      return ok({ orders: batch.map(row => staffOrder(row)), hasMore, nextCursor: hasMore ? key(batch[batch.length - 1]) : null });
    }
    if (!['staff.orderDetail', 'staff.orderAdvance'].includes(action)) return fail('UNSUPPORTED', '预览暂不支持该操作');
    const order = orders.find(row => row._id === orderId);
    if (!order) return fail('STAFF_ORDER_NOT_FOUND', '找不到该订单');
    if (action === 'staff.orderDetail') return ok({ order: staffOrder(order, true) });
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || typeof requestId !== 'string' || !requestId.trim() ||
        requestId.length > 128 || ['status', 'nextStatus', 'targetStatus'].some(key => key in data)) {
      return fail('INVALID_ARGUMENT', '订单推进参数无效');
    }
    const replay = staffRequests.get(requestId);
    if (replay) {
      if (replay.orderId !== orderId) return fail('INVALID_ARGUMENT', '请求与原订单不符');
      return ok({ order: replay, idempotent: true });
    }
    const handoff = order.fulfillmentType === 'DELIVERY' ? 'SHIPPING' : 'READY_FOR_PICKUP';
    const next = { PAID: 'BAKING', BAKING: handoff, [handoff]: 'FINISHED' }[order.status];
    if (!next || staffOrder(order).fulfillmentPaused || order.version !== expectedVersion) {
      return fail('STAFF_ORDER_STATE_CONFLICT', '订单状态已变化或履约已暂停');
    }
    transition(order, next, now());
    const detail = staffOrder(order, true);
    staffRequests.set(requestId, detail);
    return ok({ order: detail, idempotent: false });
  }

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
    const product = published(current ? current.goodsId : item.goodsId);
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
      spec: specText(spec), specData: { ...spec },
      priceCents, price: priceCents / 100, basePriceCents, currentBasePriceCents: basePriceCents
    });
    return ok({ cartItemId });
  }

  function currentLine(row) {
    const product = published(row.goodsId);
    const basePriceCents = product && product.priceCents;
    const specConfig = product && product.specConfig;
    const priceCents = calculatePriceCents(basePriceCents, row.specData, specConfig);
    const valid = Number.isSafeInteger(priceCents);
    const name = product ? product.name : row.name;
    return {
      ...row, imageUrl: product ? product.imageUrl : row.imageUrl,
      name: valid ? name : name + (product ? '（请重选规格）' : '（已下架）'),
      specConfig, basePriceCents, currentBasePriceCents: basePriceCents,
      priceCents: valid ? priceCents : null, price: valid ? priceCents / 100 : null
    };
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
    const lines = cartItemIds.map(id => currentLine(cart.get(id)));
    for (const line of lines) {
      if (line.currentBasePriceCents === null) return fail('GOODS_OFF_SHELF', '商品已下架，请返回购物车移除');
      if (line.priceCents === null) return fail('INVALID_SPEC', '商品规格已变更，请返回购物车重新选择');
      if (!club && line.priceCents !== cart.get(line._id).priceCents) return fail('PRICE_CHANGED', '商品价格已变更，请返回购物车确认');
    }
    if (data.addon != null) {
      const {goodsId, spec, quantity} = data.addon;
      const product = published(goodsId);
      if (!club || quantity !== 1 || !validAddon(product)) return fail('ADDON_UNAVAILABLE', '该加价购商品暂不可用');
      const priceCents = calculatePriceCents(product.addonPriceCents, spec, product.specConfig);
      if (!Number.isSafeInteger(priceCents)) return fail('INVALID_SPEC', '请重新选择加价购商品的规格');
      lines.push({ goodsId, quantity, addon:true, name:product.name, imageUrl:product.imageUrl,
        priceCents, price:priceCents / 100, spec:specText(spec), specData:{...spec} });
    }
    const order = makeOrder('order-' + (orders.length + 1), lines, slot, address, createdAt);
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
    if (club && action === 'club.addons') {
      const items = activeAddons(catalog()).map(({goodsId, name, imageUrl, addonPriceCents, priceCents, specConfig}) =>
        ({goodsId, name, imageUrl, addonPriceCents, priceCents, specConfig}));
      return ok({items});
    }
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
      order.version++;
      order.updatedAt = requested.requestedAt;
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
    if ((action === 'payment.create' || action === 'payment.query') && Number.isFinite(order.paidAt)) {
      return ok({ orderId, attemptId: 'payment-' + orderId, state: 'CONFIRMED' });
    }
    return fail('INVALID_ORDER_TRANSITION', '当前订单状态不允许此操作');
  }

  const available = catalog().filter(item => item.specConfig && Number.isSafeInteger(item.priceCents) && item.priceCents >= 0);
  const seed = available[1] || available[0];
  if (seed) {
    syncCart({ items: [{ goodsId: seed.goodsId, quantity: 1, spec: defaultSpec(seed.specConfig) }] });
    sampleTicket = cart.values().next().value;
    const createdAt = now() - 7 * 24 * HOUR;
    const slot = slotsAt(createdAt)[0];
    const order = makeOrder('order-1', [...cart.values()], slot, null, createdAt);
    transition(order, 'PAID', createdAt + 60000);
    transition(order, 'BAKING', slot.startAt - 2 * HOUR);
    transition(order, 'READY_FOR_PICKUP', slot.startAt);
    transition(order, 'FINISHED', slot.startAt + HOUR / 2);
    orders.push(order);
  }

  return function shop(name, data = {}) {
    switch (name) {
      case 'getGoodsList': {
        const keyword = String(data.keyword || '').trim().toLowerCase();
        const rows = popular().filter(item => (!data.category || data.category === 'all' || item.category === data.category) &&
          (item.name + ' ' + (item.desc || '')).toLowerCase().includes(keyword));
        return page(rows, 'items', data);
      }
      case 'getGoodsDetail': {
        const product = published(data.goodsId);
        return product ? ok({ product }) : fail('GOODS_UNAVAILABLE', '商品已下架或不存在');
      }
      case 'getRecommendGoods':
        if (data.scene === 'cart') {
          const products = catalog();
          const active = new Set(club && cart.size ? activeAddons(products) : []);
          for (const row of products) if (!active.has(row)) {
            row.addonEnabled = false;
            delete row.addonPriceCents;
          }
          return ok(rankPairings({ config: getPairings?.().config, goods: products, cart: [...cart.values()], orders }));
        }
        return ok(popular().sort((a, b) => Number(b.isRecommend) - Number(a.isRecommend)).slice(0, 4));
      case 'getCartList': {
        const lines = [...cart.values()].map(currentLine);
        for (const line of lines) if (line.priceCents !== null) cart.set(line._id, line);
        return ok(lines);
      }
      case 'syncCart': return syncCart(data);
      case 'orderService': return orderService(data);
      case 'staffOrderService': return staffEnabled ? staffOrderService(data) : fail('STAFF_FORBIDDEN', '仅限商家预览');
      default: return fail('UNSUPPORTED', '本地预览不支持该操作');
    }
  };
}

module.exports = { createShop };
