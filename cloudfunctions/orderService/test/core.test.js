'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ADVANCE_MS,
  BusinessError,
  allowedActions,
  deliveryFee,
  eventDocumentId,
  generateSlots,
  mainPath,
  nextStatus,
  normalizeAddress,
  normalizeLegacyOrder,
  orderDocumentId,
  publicCapabilities,
  validStoreCoordinates,
  validateRequestId,
  validateSlot
} = require('../core');
const { normalizeSpec, pricedOrderItem, validateQuantity } = require('../pricing');

function expectCode(fn, code) {
  assert.throws(fn, error => error instanceof BusinessError && error.code === code);
}

test('delivery fee rounds every started driving kilometer and rejects over 30km', () => {
  assert.deepEqual(deliveryFee(1), { distanceMeters: 1, roundedKilometers: 1, deliveryFeeCents: 300 });
  assert.equal(deliveryFee(1000).deliveryFeeCents, 300);
  assert.equal(deliveryFee(1001).deliveryFeeCents, 600);
  assert.equal(deliveryFee(30000).deliveryFeeCents, 9000);
  expectCode(() => deliveryFee(30001), 'OUT_OF_DELIVERY_RANGE');
  expectCode(() => deliveryFee(1.5), 'ROUTE_UNAVAILABLE');
});

test('slots are hourly, within 09:00-21:00, and at least 24 hours ahead', () => {
  const now = Date.UTC(2026, 7, 25, 1, 30); // 2026-08-25 09:30 China
  const slots = generateSlots(now);
  assert.ok(slots.length > 0);
  assert.ok(slots.every(slot => slot.startAt >= now + ADVANCE_MS));
  assert.ok(slots.every(slot => /T(09|1\d|20):00\+08:00$/.test(slot.id)));
  assert.equal(validateSlot({ id: slots[0].id }, now).id, slots[0].id);
  expectCode(() => validateSlot({ id: '2026-08-25T10:00+08:00' }, now), 'INVALID_SLOT');
});

test('slots preserve a half-hour opening boundary', () => {
  const now = Date.UTC(2026, 7, 25, 0, 0); // 2026-08-25 08:00 China
  const slots = generateSlots(now, 1, {
    minAdvanceHours: 0,
    businessHours: { open: '09:30', close: '12:00' }
  });
  assert.deepEqual(slots.map(slot => slot.id), [
    '2026-08-25T09:30+08:00',
    '2026-08-25T10:30+08:00'
  ]);
  assert.equal(slots[0].label, '2026-08-25 09:30-10:30');
});

test('slots remain available for the maximum configured advance window', () => {
  const now = Date.UTC(2026, 7, 25, 0, 0);
  const slots = generateSlots(now, 14, {
    minAdvanceHours: 720,
    businessHours: { open: '09:00', close: '21:00' }
  });
  assert.ok(slots.length > 0);
  assert.ok(slots.every(slot => slot.startAt >= now + 720 * 60 * 60 * 1000));
});

test('delivery fee follows the configured radius and per-kilometer rate', () => {
  const config = { deliveryRadiusMeters: 2500, deliveryRateCentsPerStartedKm: 125 };
  assert.equal(deliveryFee(1001, config).deliveryFeeCents, 250);
  expectCode(() => deliveryFee(2501, config), 'OUT_OF_DELIVERY_RANGE');
});

test('address requires a detailed address and mainland mobile number', () => {
  const input = { name: '张三', phone: '13800138000', province: '江苏省', city: '苏州市', district: '吴中区', street: '木渎镇', detail: '花样城1栋101' };
  assert.deepEqual(normalizeAddress(input), input);
  expectCode(() => normalizeAddress({ ...input, phone: '12800138000' }), 'INVALID_PHONE');
  expectCode(() => normalizeAddress({ ...input, detail: 'A' }), 'INVALID_ARGUMENT');
  expectCode(() => normalizeAddress({ ...input, street: `木渎镇${'A'.repeat(60)}` }), 'INVALID_ARGUMENT');
  expectCode(() => normalizeAddress({ ...input, street: ' 木渎镇' }), 'INVALID_ARGUMENT');
});

test('pickup and delivery use separate legal state paths', () => {
  assert.deepEqual(mainPath('STORE_PICKUP'), ['PENDING_PAY', 'PAID', 'BAKING', 'READY_FOR_PICKUP', 'FINISHED']);
  assert.deepEqual(mainPath('DELIVERY'), ['PENDING_PAY', 'PAID', 'BAKING', 'SHIPPING', 'FINISHED']);
  assert.equal(nextStatus({ status: 'BAKING', fulfillmentType: 'STORE_PICKUP' }, 'advance'), 'READY_FOR_PICKUP');
  assert.equal(nextStatus({ status: 'BAKING', fulfillmentType: 'DELIVERY' }, 'advance'), 'SHIPPING');
  expectCode(() => nextStatus({ status: 'PAID', fulfillmentType: 'DELIVERY' }, 'requestRefund'), 'INVALID_ORDER_TRANSITION');
  assert.deepEqual(allowedActions({ status: 'PAID', refundStatus: 'NONE' }, Date.now()), ['requestRefund']);
  expectCode(() => nextStatus({ status: 'CANCELLED', fulfillmentType: 'DELIVERY' }, 'pay'), 'INVALID_ORDER_TRANSITION');
});

test('pending-pay actions close at expiry and document ids are deterministic', () => {
  assert.deepEqual(allowedActions({ status: 'PENDING_PAY', expiresAt: 101 }, 100), ['startPayment', 'cancel']);
  assert.deepEqual(allowedActions({ status: 'PENDING_PAY', expiresAt: 100 }, 100), []);
  assert.equal(orderDocumentId('owner', 'request_123456'), orderDocumentId('owner', 'request_123456'));
  assert.notEqual(eventDocumentId('order', 'event_123456'), eventDocumentId('order', 'event_654321'));
  assert.equal(validateRequestId('request_123456'), 'request_123456');
  expectCode(() => validateRequestId('short'), 'INVALID_REQUEST_ID');
});

test('production route capability fails closed while pickup configuration remains readable', () => {
  const missing = publicCapabilities({ ROUTE_ADAPTER: 'tencent' });
  assert.equal(missing.deliveryAvailable, false);
  assert.equal(missing.testDistance, false);
  assert.equal(validStoreCoordinates({ STORE_LATITUDE: 'invalid', STORE_LONGITUDE: '120.5' }), false);
  assert.equal(validStoreCoordinates({ STORE_LATITUDE: '', STORE_LONGITUDE: '' }), false);
  assert.equal(validStoreCoordinates({ STORE_LATITUDE: ' ', STORE_LONGITUDE: '120.5' }), false);
  assert.equal(publicCapabilities({ ROUTE_ADAPTER: 'tencent', TENCENT_MAP_KEY: 'key', STORE_LATITUDE: 'invalid', STORE_LONGITUDE: '120.5' }).deliveryAvailable, false);
  assert.equal(publicCapabilities({ ROUTE_ADAPTER: 'tencent', TENCENT_MAP_KEY: 'key', STORE_LATITUDE: '31.2', STORE_LONGITUDE: '120.5' }).deliveryAvailable, true);
  const testMode = publicCapabilities({});
  assert.equal(testMode.deliveryAvailable, true);
  assert.equal(testMode.paymentMode, 'disabled');
  assert.equal(testMode.paymentAvailable, false);
  assert.equal(testMode.testPayment, false);
  assert.equal(testMode.testNotification, true);
  assert.equal(testMode.testDistance, true);
  const enabledTestMode = publicCapabilities({ WECHAT_PAY_MODE: 'test', FEATURE_PAYMENT_ENABLED: 'true' });
  assert.equal(enabledTestMode.paymentMode, 'test');
  assert.equal(enabledTestMode.paymentAvailable, true);
  assert.equal(enabledTestMode.testPayment, true);
});

test('pricing only accepts current server specification and ignores forged price fields', () => {
  const specConfig = {
    size: [{ name: '6寸', price: 10 }], filling: ['芒果'], card: ['不需要'], candle: ['数字'],
    mention: ['不需要'], packaging: [{ name: '礼盒', priceDeltaCents: 500 }], cream: [{ name: '标准', price: 0 }]
  };
  const spec = { size: '6寸', filling: '芒果', card: '不需要', candle: '数字', mention: '不需要', packaging: '礼盒', cream: '标准' };
  assert.deepEqual(normalizeSpec(spec, specConfig), spec);
  const item = pricedOrderItem({ _id: 'goods1', name: '蛋糕', priceCents: 10000, specConfig, clientPriceCents: 1 }, spec, 2);
  assert.equal(item.unitPriceCents, 11500);
  expectCode(() => normalizeSpec({ ...spec, size: '12寸' }, specConfig), 'INVALID_SPEC');
  expectCode(() => validateQuantity(0), 'INVALID_QUANTITY');
});

test('legacy order normalization preserves readable totals and marks missing snapshots', () => {
  const order = normalizeLegacyOrder({ totalPrice: 88, status: 'FINISHED', createdAt: 10 }, 20);
  assert.equal(order.totalPriceCents, 8800);
  assert.equal(order.fulfillmentType, 'STORE_PICKUP');
  assert.equal(order.legacy, true);
  const delivery = normalizeLegacyOrder({ totalPriceCents: 9300, deliveryFeeCents: 300, status: 'FINISHED' }, 20);
  assert.equal(delivery.subtotalCents, 9000);
  assert.equal(delivery.totalPriceCents, 9300);
});
