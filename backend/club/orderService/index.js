'use strict';

const https = require('https');
const cloud = require('./mini-sdk');
const {
  BusinessError,
  FULFILLMENT_TYPES,
  PAYMENT_TTL_MS,
  REFUND_PAUSED_STATUSES,
  STORE,
  deliveryFee,
  decodeOrderCursor,
  deterministicId,
  eventDocumentId,
  encodeOrderCursor,
  fullAddress,
  generateSlots,
  nextStatus,
  normalizeAddress,
  normalizeLegacyOrder,
  normalizePageSize,
  orderDocumentId,
  publicCapabilities,
  validateId,
  validateRequestId,
  validateSlot,
  validStoreCoordinates
} = require('./core');
const { pricedOrderItem } = require('./pricing');
const { isAddonProduct, pricedAddonItem, publicAddon, validateAddonSelection } = require('./addon');
const { hash, log } = require('./observability');
const { createPaymentService } = require('./payment/service');
const { createRefundService } = require('./refund/service');
const { createStaffService } = require('./staff/service');
const { DEFAULT_CONFIG, loadStoreConfig } = require('./store-config');
const { checkout, release } = require('./club');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const command = db.command;
const paymentService = createPaymentService({
  db,
  command,
  BusinessError,
  deterministicId,
  eventDocumentId,
  validateId,
  validateRequestId,
  env: process.env
});
const refundService = createRefundService({
  db,
  command,
  BusinessError,
  deterministicId,
  validateId,
  validateRequestId,
  env: process.env
});
const staffService = createStaffService({
  db,
  command,
  BusinessError,
  deterministicId,
  eventDocumentId,
  fullAddress,
  nextStatus,
  validateId,
  validateRequestId,
  hash,
  env: process.env
});

async function guardedRefundAction(method, event, openid) {
  await staffService.authorize(event, openid);
  return refundService[method](event, openid);
}

function responseError(error) {
  const business = error instanceof BusinessError || /^CLUB_/.test(error.code) || error.code === 'INSUFFICIENT_SCORES';
  const code = business ? error.code : 'INTERNAL_ERROR';
  log('error', 'orderService', 'request', { errorCode: code });
  console.error('[云函数] [orderService] failed', { code });
  return { success: false, code, errMsg: business ? error.message : '订单服务暂时不可用，请稍后重试' };
}

function getStoreSnapshot(config = DEFAULT_CONFIG) {
  const latitude = Number(process.env.STORE_LATITUDE);
  const longitude = Number(process.env.STORE_LONGITUDE);
  return {
    ...STORE, name: config.name, address: config.address, phone: config.phone, timezone: config.timezone,
    configVersion: config.version,
    coordinates: config.coordinates || (config.version === 0 && validStoreCoordinates(process.env) ? { latitude, longitude } : null)
  };
}

function httpsJson(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { timeout: timeoutMs }, result => {
      let body = '';
      result.setEncoding('utf8');
      result.on('data', chunk => { body += chunk; });
      result.on('end', () => {
        if (result.statusCode < 200 || result.statusCode >= 300) return reject(new Error('HTTP_STATUS'));
        try { resolve(JSON.parse(body)); } catch (_) { reject(new Error('INVALID_JSON')); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('TIMEOUT')));
    request.on('error', reject);
  });
}

async function tencentRoute(address, config = DEFAULT_CONFIG) {
  const key = process.env.TENCENT_MAP_KEY;
  const store = getStoreSnapshot(config);
  if (!key || !store.coordinates) throw new BusinessError('ROUTE_UNAVAILABLE', '配送路线服务尚未配置，请选择到店自提');
  const geocodeUrl = new URL('https://apis.map.qq.com/ws/geocoder/v1/');
  geocodeUrl.searchParams.set('key', key);
  geocodeUrl.searchParams.set('address', fullAddress(address));
  geocodeUrl.searchParams.set('policy', '0');
  const geocode = await httpsJson(geocodeUrl);
  const result = geocode && geocode.status === 0 && geocode.result;
  const destinationLatitude = result && result.location && Number(result.location.lat);
  const destinationLongitude = result && result.location && Number(result.location.lng);
  if (!result || !Number.isFinite(destinationLatitude) || !Number.isFinite(destinationLongitude)
    || Number(result.reliability) < 7 || Number(result.level) < 9) {
    throw new BusinessError('INVALID_ADDRESS', '地址定位不够准确，请补充门牌号后重试');
  }
  const routeUrl = new URL('https://apis.map.qq.com/ws/direction/v1/driving/');
  routeUrl.searchParams.set('key', key);
  routeUrl.searchParams.set('from', `${store.coordinates.latitude},${store.coordinates.longitude}`);
  routeUrl.searchParams.set('to', `${destinationLatitude},${destinationLongitude}`);
  const route = await httpsJson(routeUrl);
  const candidate = route && route.status === 0 && route.result && Array.isArray(route.result.routes) && route.result.routes[0];
  const meters = candidate && Number(candidate.distance);
  if (!Number.isSafeInteger(meters) || meters < 1) throw new BusinessError('ROUTE_UNAVAILABLE', '暂时无法规划配送驾车路线');
  return {
    ...deliveryFee(meters, config),
    destination: { latitude: destinationLatitude, longitude: destinationLongitude },
    provider: 'tencent',
    mode: 'DRIVING',
    testMode: false
  };
}

async function quoteRoute(address, config = DEFAULT_CONFIG) {
  if (!config.deliveryEnabled) throw new BusinessError('DELIVERY_DISABLED', '门店当前未开放配送');
  const mode = process.env.ROUTE_ADAPTER === 'tencent' ? 'tencent' : 'test';
  if (mode === 'tencent') {
    try { return await tencentRoute(address, config); } catch (error) {
      if (error instanceof BusinessError) throw error;
      throw new BusinessError('ROUTE_UNAVAILABLE', '配送路线服务暂时不可用，请稍后重试或选择自提');
    }
  }
  const configured = Number(process.env.TEST_ROUTE_DISTANCE_METERS || 5000);
  if (!Number.isSafeInteger(configured)) throw new BusinessError('ROUTE_UNAVAILABLE', '测试距离配置无效');
  return { ...deliveryFee(configured, config), destination: null, provider: 'test-fixture', mode: 'DRIVING', testMode: true };
}

async function document(collection, id, source = db) {
  const result = await source.collection(collection).doc(id).get();
  return result.data || null;
}

async function ownedOrder(orderId, openid, source = db) {
  const order = await document('orders', validateId(orderId, '订单ID'), source);
  if (!order || order._openid !== openid) throw new BusinessError('FORBIDDEN', '订单不存在或无权访问');
  return order;
}

async function ownedSavedAddress(addressId, openid, source = db) {
  const id = validateId(addressId, '地址 ID');
  const result = await source.collection('addresses').where({ _id: id, _openid: openid }).limit(1).get();
  const saved = result.data && result.data[0];
  if (!saved) throw new BusinessError('ADDRESS_NOT_FOUND', '收货地址不存在');
  if (!Number.isSafeInteger(saved.version) || saved.version < 1) {
    throw new BusinessError('INVALID_ADDRESS', '收货地址数据无效，请重新编辑');
  }
  return { id, version: saved.version, address: normalizeAddress(saved) };
}

async function buildItems(source, openid, cartItemIds, addonSelection = null) {
  // PostgreSQL 每次事务操作都会重放前序请求。批量读取后按用户选取顺序还原明细。
  const rows = await source.collection('cart').where({ _openid: openid, _id: command.in(cartItemIds) })
    .limit(cartItemIds.length).get();
  const carts = new Map(rows.data.map(cart => [cart._id, cart]));
  if (carts.size !== cartItemIds.length) throw new BusinessError('FORBIDDEN', '购物车商品不存在或无权结算');
  const goodsIds = [...new Set(rows.data.map(cart => validateId(cart.goodsId, '商品ID')))];
  const products = await source.collection('goods').where({ _id: command.in(goodsIds), status: 1 })
    .limit(goodsIds.length).get();
  const catalog = new Map(products.data.map(goods => [goods._id, goods]));
  const items = cartItemIds.map(cartItemId => {
    const cart = carts.get(cartItemId);
    const goods = catalog.get(cart.goodsId);
    if (!goods) throw new BusinessError('GOODS_OFF_SHELF', '商品已下架或不存在');
    return { cartItemId, ...pricedOrderItem(goods, cart.spec || cart.specText, cart.quantity) };
  });
  const addon = validateAddonSelection(addonSelection);
  if (addon) {
    const goods = await document('goods', addon.goodsId, source);
    if (!isAddonProduct(goods)) throw new BusinessError('ADDON_UNAVAILABLE', '加价购商品不可用');
    items.push({ cartItemId: null, ...pricedAddonItem(goods, addon.spec, addon.quantity) });
  }
  return items;
}

async function listAddons() {
  const result = await db.collection('goods').where({ status: 1, addonEnabled: true }).limit(20).get();
  return { items: result.data.filter(isAddonProduct).map(publicAddon), maxPerOrder: 1 };
}

function validateCartIds(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20 || new Set(value).size !== value.length) {
    throw new BusinessError('INVALID_ARGUMENT', '请选择1-20项不重复的购物车商品');
  }
  return value.map(id => validateId(id, '购物车记录'));
}

function publicOrder(order, now = Date.now()) {
  const normalized = normalizeLegacyOrder(order, now);
  delete normalized._openid;
  delete normalized.paymentAttemptId;
  delete normalized.paymentTransactionId;
  return normalized;
}

async function createOrder(event, openid) {
  const preview = event.action === 'club.quote';
  const enabled = process.env.MP_CLUB_ENABLED === 'true';
  const requestId = preview ? null : validateRequestId(event.requestId);
  const orderId = preview ? null : orderDocumentId(openid, requestId);
  const existing = !preview && await document('orders', orderId);
  if (existing && existing._openid === openid) return { order: publicOrder(existing), idempotentReplay: true };
  if (!enabled && (preview || event.club != null)) {
    throw new BusinessError('CLUB_DISABLED', '会员优惠暂未开放，请刷新结算页');
  }

  const storeConfig = await loadStoreConfig(db);
  const requestedStoreConfigVersion = event.storeConfigVersion === undefined ? 0 : event.storeConfigVersion;
  if (!Number.isSafeInteger(requestedStoreConfigVersion) || requestedStoreConfigVersion !== storeConfig.version) {
    throw new BusinessError('STORE_CONFIG_CHANGED', '门店配置已更新，请刷新结算页后重试');
  }
  const cartItemIds = validateCartIds(event.cartItemIds);
  if (!FULFILLMENT_TYPES.includes(event.fulfillmentType)) throw new BusinessError('INVALID_FULFILLMENT', '请选择有效履约方式');
  if (event.fulfillmentType === 'STORE_PICKUP' && !storeConfig.pickupEnabled) throw new BusinessError('PICKUP_DISABLED', '门店当前未开放自提');
  if (event.fulfillmentType === 'DELIVERY' && !storeConfig.deliveryEnabled) throw new BusinessError('DELIVERY_DISABLED', '门店当前未开放配送');
  const now = Date.now();
  const scheduleSlot = preview ? null : validateSlot(event.scheduleSlot, now, storeConfig);
  const hasAddressId = event.fulfillmentType === 'DELIVERY'
    && event.addressId !== undefined && event.addressId !== null && event.addressId !== '';
  const savedAddress = hasAddressId ? await ownedSavedAddress(event.addressId, openid) : null;
  const address = event.fulfillmentType === 'DELIVERY'
    ? (savedAddress ? savedAddress.address : normalizeAddress(event.address))
    : null;
  const route = address ? await quoteRoute(address, storeConfig) : null;

  const transaction = await db.startTransaction();
  try {
    const replay = !preview && (await transaction.collection('orders').doc(orderId).get()).data;
    if (replay) {
      await transaction.rollback();
      if (replay._openid !== openid) {
        throw new BusinessError('FORBIDDEN', '订单不存在或无权访问');
      }
      return { order: publicOrder(replay), idempotentReplay: true };
    }
    const transactionStoreConfig = await loadStoreConfig(transaction);
    if (transactionStoreConfig.version !== requestedStoreConfigVersion) {
      throw new BusinessError('STORE_CONFIG_CHANGED', '门店配置已更新，请刷新结算页后重试');
    }
    let finalAddress = address;
    if (savedAddress) {
      const currentAddress = await ownedSavedAddress(savedAddress.id, openid, transaction);
      if (currentAddress.version !== savedAddress.version) {
        throw new BusinessError('VERSION_CONFLICT', '收货地址已更新，请确认后重试');
      }
      finalAddress = currentAddress.address;
    }
    const items = await buildItems(transaction, openid, cartItemIds, event.addon);
    const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
    const deliveryFeeCents = route ? route.deliveryFeeCents : 0;
    const club = enabled ? await checkout(transaction, {
      openid, orderId, selection: event.club, subtotalCents, deliveryFeeCents, now: Date.now()
    }) : null;
    if (preview) {
      await transaction.rollback();
      return club;
    }
    const totalPriceCents = club ? club.totalPriceCents : subtotalCents + deliveryFeeCents;
    const statusEventId = eventDocumentId(orderId, 'created');
    const capabilities = publicCapabilities(process.env, transactionStoreConfig);
    const order = {
      _openid: openid,
      requestId,
      items: items.map(({ cartItemId, ...item }) => item),
      subtotalCents,
      deliveryFeeCents,
      ...(club ? { club, discountCents: subtotalCents + deliveryFeeCents - totalPriceCents } : {}),
      totalPriceCents,
      totalPrice: totalPriceCents / 100,
      fulfillmentType: event.fulfillmentType,
      storeSnapshot: getStoreSnapshot(transactionStoreConfig),
      storeConfigVersion: transactionStoreConfig.version,
      addressSnapshot: finalAddress ? { ...finalAddress, coordinates: route.destination } : null,
      address: finalAddress || {},
      phone: finalAddress ? finalAddress.phone : '',
      scheduleSlot,
      routeSnapshot: route,
      paymentMode: capabilities.paymentMode,
      notificationMode: capabilities.notificationMode,
      status: 'PENDING_PAY',
      refundStatus: 'NONE',
      refundId: null,
      fulfillmentPaused: false,
      statusHistory: [{ from: null, to: 'PENDING_PAY', at: now, source: 'customer', eventId: statusEventId }],
      version: 1,
      expiresAt: now + PAYMENT_TTL_MS,
      createdAt: now,
      updatedAt: now
    };
    await transaction.collection('orders').doc(orderId).set({ data: order });
    const removed = await transaction.collection('cart').where({ _openid: openid, _id: command.in(cartItemIds) }).remove();
    if (removed.stats.removed !== items.length) {
      throw new BusinessError('VERSION_CONFLICT', '购物车已更新，请重新确认');
    }
    await transaction.collection('order_notifications').doc(statusEventId).set({ data: {
      _openid: openid, orderId, transitionEventId: statusEventId, eventType: 'ORDER_STATUS_CHANGED',
      from: null, to: 'PENDING_PAY', adapterMode: 'test', deliveryStatus: 'TEST_RECORDED', createdAt: now
    } });
    await transaction.commit();
    return { order: publicOrder({ ...order, _id: orderId }), idempotentReplay: false };
  } catch (error) {
    await transaction.rollback();
    const replay = !preview && await document('orders', orderId);
    if (replay && replay._openid === openid) return { order: publicOrder(replay), idempotentReplay: true };
    throw error;
  }
}

async function transition(orderId, openid, action, eventId, source) {
  const safeEventId = validateRequestId(eventId);
  const transaction = await db.startTransaction();
  try {
    const order = await ownedOrder(orderId, openid, transaction);
    const transitionId = eventDocumentId(orderId, safeEventId);
    if ((order.statusHistory || []).some(item => item.eventId === transitionId)) {
      await transaction.rollback();
      return { order: publicOrder(order), idempotentReplay: true };
    }
    const refundStatus = order.refundStatus || 'NONE';
    if (action === 'advance' && (REFUND_PAUSED_STATUSES.includes(refundStatus) || refundStatus === 'SUCCEEDED')) {
      throw new BusinessError('REFUND_STATE_CONFLICT', '退款处理中，当前订单不可继续履约');
    }
    const to = nextStatus(order, action);
    const now = Date.now();
    if (action === 'expire' && !isExpired(order, now)) {
      throw new BusinessError('INVALID_ORDER_TRANSITION', '订单尚未到期');
    }
    if (order.club && to === 'CANCELLED') await release(transaction, order, now);
    const history = [...(order.statusHistory || []), { from: order.status, to, at: now, source, eventId: transitionId }];
    const dates = to === 'PAID' ? { paidAt: now } : to === 'CANCELLED' ? { cancelledAt: now } : to === 'FINISHED' ? { finishedAt: now } : {};
    await transaction.collection('orders').doc(orderId).update({ data: {
      status: to, statusHistory: history, version: (order.version || 0) + 1, updatedAt: now, ...dates
    } });
    if (to === 'PAID') {
      for (const item of order.items || []) {
        await transaction.collection('goods').doc(item.goodsId).update({ data: { buyCount: command.inc(item.quantity), updatedAt: now } });
      }
    }
    await transaction.collection('order_notifications').doc(transitionId).set({ data: {
      _openid: openid, orderId, transitionEventId: transitionId, eventType: 'ORDER_STATUS_CHANGED',
      from: order.status, to, adapterMode: 'test', deliveryStatus: 'TEST_RECORDED', createdAt: now
    } });
    await transaction.commit();
    return { order: publicOrder({ ...order, status: to, statusHistory: history, version: (order.version || 0) + 1, updatedAt: now, ...dates }), idempotentReplay: false };
  } catch (error) {
    await transaction.rollback();
    if (!(error instanceof BusinessError)) {
      const current = await ownedOrder(orderId, openid);
      const transitionId = eventDocumentId(orderId, safeEventId);
      if ((current.statusHistory || []).some(item => item.eventId === transitionId)) return { order: publicOrder(current), idempotentReplay: true };
    }
    throw error;
  }
}

function isExpired(order, now) {
  const { expiresAt } = normalizeLegacyOrder(order, now);
  return order.status === 'PENDING_PAY' && Number.isSafeInteger(expiresAt) && now >= expiresAt;
}

function expiryEventId(order, now) {
  return 'expire_' + String(normalizeLegacyOrder(order, now).expiresAt).padStart(13, '0');
}

async function expireIfNeeded(order, openid) {
  const now = Date.now();
  if (!isExpired(order, now)) return publicOrder(order, now);
  const eventId = expiryEventId(order, now);
  try { return (await transition(order._id, openid, 'expire', eventId, 'system')).order; }
  catch (error) {
    if (error instanceof BusinessError && error.code === 'INVALID_ORDER_TRANSITION') return publicOrder(await ownedOrder(order._id, openid));
    throw error;
  }
}

async function listOrders(openid, event) {
  const pageSize = normalizePageSize(event.pageSize);
  const cursor = decodeOrderCursor(event.cursor);
  const owner = { _openid: openid };
  const criteria = cursor ? command.and([
    owner,
    command.or([
      { createdAt: command.lt(cursor.createdAt) },
      command.and([{ createdAt: cursor.createdAt }, { _id: command.lt(cursor._id) }])
    ])
  ]) : owner;
  const result = await db.collection('orders').where(criteria)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc').limit(pageSize + 1).get();
  const page = (result.data || []).slice(0, pageSize);
  const orders = [];
  for (const order of page) orders.push(order.status === 'PENDING_PAY' ? await expireIfNeeded(order, openid) : publicOrder(order));
  const hasMore = (result.data || []).length > pageSize;
  return { orders, hasMore, nextCursor: hasMore && page.length ? encodeOrderCursor(page[page.length - 1]) : null };
}

async function expireBatch(event) {
  const configuredToken = process.env.EXPIRE_SCHEDULER_TOKEN;
  if (!configuredToken || event.schedulerToken !== configuredToken) {
    throw new BusinessError('FORBIDDEN', '定时过期入口未授权');
  }
  const now = Date.now();
  const result = await db.collection('orders').where({
    status: 'PENDING_PAY',
    expiresAt: command.lte(now)
  }).limit(50).get();
  let expiredCount = 0;
  for (const order of result.data || []) {
    try {
      await transition(order._id, order._openid, 'expire', expiryEventId(order, now), 'scheduler');
      expiredCount += 1;
    } catch (error) {
      if (!(error instanceof BusinessError) || error.code !== 'INVALID_ORDER_TRANSITION') throw error;
    }
  }
  return { scannedCount: (result.data || []).length, expiredCount, hasMore: (result.data || []).length === 50 };
}

async function orderDetail(orderId, openid) {
  const order = await ownedOrder(orderId, openid);
  const current = order.status === 'PENDING_PAY' ? await expireIfNeeded(order, openid) : publicOrder(order);
  const notifications = await db.collection('order_notifications').where({ _openid: openid, orderId }).orderBy('createdAt', 'asc').limit(100).get();
  const refundResult = await refundService.detail({ orderId }, openid);
  current.allowedActions = (current.allowedActions || []).filter(action => action !== 'requestRefund');
  if (refundResult.canRequest) current.allowedActions.push('requestRefund');
  return {
    order: current,
    refund: refundResult.refund,
    capabilities: publicCapabilities(process.env),
    notifications: (notifications.data || []).map(item => ({ eventType: item.eventType, from: item.from, to: item.to, deliveryStatus: item.deliveryStatus, adapterMode: item.adapterMode, createdAt: item.createdAt }))
  };
}

async function handleAction(event, openid) {
  const action = event.orderAction;
  if (!['cancel', 'advance'].includes(action)) throw new BusinessError('FORBIDDEN_ACTION', '不支持的订单操作');
  if (action === 'advance' && process.env.ORDER_ADMIN_TEST_MODE !== 'enabled') throw new BusinessError('FORBIDDEN', '履约推进仅对受控测试环境开放');
  const before = await ownedOrder(event.orderId, openid);
  const current = before.status === 'PENDING_PAY' ? await expireIfNeeded(before, openid) : publicOrder(before);
  return transition(event.orderId, openid, action, event.eventId, action === 'advance' ? 'admin-test' : 'customer');
}

async function startPayment(event, openid) {
  const order = await ownedOrder(event.orderId, openid);
  if (isExpired(order, Date.now())) {
    await expireIfNeeded(order, openid);
    throw new BusinessError('ORDER_EXPIRED', '订单已取消或已过期');
  }
  return paymentService.createPayment(event, openid);
}

exports.main = async event => {
  const startedAt = Date.now();
  try {
    const action = event && event.action;
    if (action === 'getConfig') {
      const config = await loadStoreConfig(db);
      const capabilities = { ...publicCapabilities(process.env, config), clubEnabled: process.env.MP_CLUB_ENABLED === 'true' };
      return { success: true, data: { store: getStoreSnapshot(config), storeConfigVersion: config.version, slots: generateSlots(Date.now(), undefined, config), capabilities, rules: { minAdvanceHours: config.minAdvanceHours, hours: `${config.businessHours.open}-${config.businessHours.close}`, maxDistanceMeters: config.deliveryRadiusMeters, deliveryRateCentsPerStartedKm: config.deliveryRateCentsPerStartedKm, pickupEnabled: config.pickupEnabled, deliveryEnabled: config.deliveryEnabled, paymentExpiresMinutes: 30 } } };
    }
    if (action === 'expireBatch') {
      const data = await expireBatch(event);
      return { success: true, data };
    }
    const openid = cloud.getWXContext().OPENID;
    if (!openid) throw new BusinessError('UNAUTHENTICATED', '无法获取用户身份');
    let data;
    if (action === 'quote') {
      const address = normalizeAddress(event.address);
      const config = await loadStoreConfig(db);
      data = { route: await quoteRoute(address, config), storeConfigVersion: config.version, capabilities: publicCapabilities(process.env, config) };
    } else if (action === 'club.addons') {
      if (process.env.MP_CLUB_ENABLED !== 'true') throw new BusinessError('CLUB_DISABLED', '会员营销暂未开放');
      data = await listAddons();
    }
    else if (action === 'create' || action === 'club.quote') data = await createOrder(event, openid);
    else if (action === 'payment.create') data = await startPayment(event, openid);
    else if (action === 'payment.query') data = await paymentService.queryPayment(event, openid);
    else if (action === 'refund.request') data = await refundService.requestRefund(event, openid);
    else if (action === 'refund.detail') data = await refundService.detail(event, openid);
    else if (action === 'refund.staffList') data = await guardedRefundAction('staffList', event, openid);
    else if (action === 'refund.review') data = await guardedRefundAction('review', event, openid);
    else if (action === 'refund.retry') data = await guardedRefundAction('retry', event, openid);
    else if (action === 'refund.query') data = await refundService.query(event, openid);
    else if (action === 'staff.capabilities') data = await staffService.capabilities(event, openid);
    else if (action === 'staff.orderList') data = await staffService.orderList(event, openid);
    else if (action === 'staff.orderDetail') data = await staffService.orderDetail(event, openid);
    else if (action === 'staff.orderAdvance') data = await staffService.orderAdvance(event, openid);
    else if (action === 'list') data = await listOrders(openid, event);
    else if (action === 'detail') data = await orderDetail(event.orderId, openid);
    else if (action === 'operate') data = await handleAction(event, openid);
    else throw new BusinessError('FORBIDDEN_ACTION', '不支持的订单服务操作');
    log('log', 'orderService', action, { requestIdHash: hash(event && (event.requestId || event.eventId)), userHash: hash(openid), durationMs: Date.now() - startedAt });
    return { success: true, data };
  } catch (error) { return responseError(error); }
};

exports._test = {
  buildItems,
  createOrder,
  expireBatch,
  getStoreSnapshot,
  guardedRefundAction,
  ownedSavedAddress,
  quoteRoute,
  refundService,
  staffService,
  tencentRoute,
  transition
};

exports.main = cloud.protect(exports.main);
