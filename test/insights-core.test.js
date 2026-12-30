'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rangeFor, summarize } = require('../backend/club/benefitService/insights-core');
const hour = 3600000;
const day = 24 * hour;
const midnight = Date.parse('2027-01-01T00:00:00+08:00');
const now = midnight + 10 * hour + 300;
const cake = { goodsId: 'product-secret', name: '芭乐布蕾', quantity: 1, unitPriceCents: 29800 };
const order = (patch = {}) => ({
  _id: 'order-secret', _openid: 'user-secret', paymentMode: 'production', status: 'PAID',
  paidAt: now, totalPriceCents: 29800, items: [cake], ...patch
});
const report = (orders = [], users = [], days = 7) => summarize({ orders, users, days, now });

test('北京时间日界线与跨年周期不受设备时区影响，选择范围只接受整数 1、7、30', () => {
  for (const days of [1, 7, 30]) {
    assert.deepEqual(rangeFor(days, now), {
      from: midnight - (days - 1) * day,
      previousFrom: midnight - (days * 2 - 1) * day,
      to: now
    });
  }
  assert.equal(rangeFor(1, midnight - 1).from, midnight - day);
  assert.equal(rangeFor(1, midnight).from, midnight);
  for (const input of [0, -7, 3, 14, 31, '7', 1.5, Infinity, {}, undefined]) {
    assert.throws(() => rangeFor(input, now), { code: 'OPS_INVALID' });
  }
  for (const input of [NaN, Infinity, 123.4, null]) {
    assert.throws(() => rangeFor(1, input), { code: 'OPS_INVALID' });
  }
});

test('上期首毫秒、本期首毫秒与当前时刻分别计入，未来数据与更早记录排除', () => {
  const { from, previousFrom } = rangeFor(7, now);
  const times = [previousFrom - 1, previousFrom, from - 1, from, now, now + 1];
  const rows = times.map((paidAt, i) => order({ paidAt, _id: String(i), totalPriceCents: 100 + i }));
  const users = times.map((createdAt, i) => ({ _id: String(i), createdAt }));
  const { previous, current, series } = report(rows, users);
  assert.equal(previous.netCents, 203);
  assert.equal(previous.newMembers, 2);
  assert.equal(current.netCents, 207);
  assert.equal(current.newMembers, 2);
  assert.equal(current.averageCents, 104);
  assert.equal(series.length, 7);
  assert.deepEqual(series[0], { at: from, netCents: 103, orderCount: 1, newMembers: 1 });
  assert.deepEqual(series[6], { at: midnight, netCents: 104, orderCount: 1, newMembers: 1 });
  assert.deepEqual(series[2], { at: from + 2 * day, netCents: 0, orderCount: 0, newMembers: 0 });
});

test('今日逐小时补齐至当前小时，空订单依然有独立的新增会员趋势', () => {
  const users = [{ createdAt: midnight + hour - 1 }, { createdAt: midnight + hour }, { createdAt: now }];
  const { series, current, products } = report([], users, 1);
  assert.equal(series.length, 11);
  assert.deepEqual(series.map(row => row.newMembers), [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(current.averageCents, 0);
  assert.equal(current.newMembers, 3);
  assert.deepEqual(products, []);
  assert.equal(report([], [], 30).series.length, 30);
  assert.equal(summarize({ orders: [], users: [], now: midnight, days: 1 }).series.length, 1);
});

test('仅生产支付记入营业额。测试支付、取消、未支付和未知状态均排除', () => {
  const statuses = ['PAID', 'BAKING', 'READY_FOR_PICKUP', 'SHIPPING', 'FINISHED', 'PENDING_PAY', 'CANCELLED', 'OTHER'];
  const orders = statuses.map(status => order({ _id: status, status }));
  for (const paymentMode of ['test', 'disabled', undefined]) orders.push(order({ paymentMode }));
  const { current } = report(orders);
  assert.equal(current.paidCount, 5);
  assert.equal(current.orderCount, 5);
  assert.equal(current.wechatCents, 5 * 29800);
  assert.equal(current.netCents, current.wechatCents);
});

test('营业额含配送费及礼卡，成功全退回冲原付款期，营销、客单价和商品只计有效单', () => {
  const club = { couponCents: 1500, discountCents: 1192, balanceUsedCents: 10000 };
  const mixed = order({ club, totalPriceCents: 18308, deliveryFeeCents: 1200 });
  const refunded = { ...mixed, _id: 'refunded', refundStatus: 'SUCCEEDED' };
  const input = [
    mixed, refunded, { ...refunded, _id: 'old', paidAt: now - 8 * day },
    order({ _id: 'legacy', refundStatus: 'REQUESTED' }),
    order({ _id: 'failed', refundStatus: 'FAILED' }),
    order({ _id: 'pending', refundStatus: 'PROCESSING' }),
    order({ _id: 'rejected', refundStatus: 'REJECTED' })
  ];
  const { current, previous, series, products } = report(input);
  assert.deepEqual(current, {
    grossCents: 175816, refundCents: 28308, netCents: 147508, wechatCents: 137508, balanceCents: 10000,
    paidCount: 6, refundCount: 1, orderCount: 5, averageCents: 29502, newMembers: 0,
    couponOrders: 1, couponCents: 1500, discountCents: 1192, couponSalesCents: 28308
  });
  assert.equal(previous.refundCents, 28308);
  assert.equal(previous.orderCount, 0);
  assert.equal(previous.netCents, 0);
  assert.equal(series[6].netCents, current.netCents);
  assert.equal(series[6].orderCount, current.orderCount);
  assert.deepEqual(products, [{ name: cake.name, quantity: 5, amountCents: 149000 }]);
});

test('规格和加价购按商品合并，优先展示最新名称，排名按件数、金额排序，至多十项', () => {
  const variants = [
    { ...cake, name: '新版布蕾', quantity: 10 },
    { ...cake, name: '新版布蕾', addon: true, unitPriceCents: 1500, regularUnitPriceCents: 29800 },
    { ...cake, name: '新版布蕾', addon: true, unitPriceCents: 0 }
  ];
  const products = Array.from({ length: 12 }, (_, i) => ({
    goodsId: 'id-' + i, name: '小蛋糕' + i, quantity: 1 + (i % 6), unitPriceCents: i * 100
  }));
  const orders = [order({ paidAt: now - hour }), order({ _id: 'second', items: [...products, ...variants] })];
  const ranking = report(orders).products;
  assert.equal(ranking.length, 10);
  assert.deepEqual(ranking[0], { name: '新版布蕾', quantity: 13, amountCents: 329300 });
  assert.equal(ranking[1].name, '小蛋糕11');
  assert.equal(ranking[2].name, '小蛋糕5');
  assert.deepEqual(report([...orders].reverse()).products, ranking);
});

test('只输出汇总，省略地址、号码、会员与商品标识，且不改动订单输入', () => {
  const data = order({ phone: 'phone-secret', address: { detail: 'address-secret' }, club: { benefitId: 'coupon-secret' } });
  const original = structuredClone(data);
  const output = report([data], [{ _id: 'account-secret', nickName: 'name-secret', createdAt: now }]);
  assert.doesNotMatch(JSON.stringify(output), /secret|_id|_openid|goodsId|benefitId/);
  assert.deepEqual(data, original);
});

test('异常金额、数量或溢出不能静默计入', () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const patch of [
    { totalPriceCents: -1 }, { totalPriceCents: 0.1 }, { club: { discountCents: '99' } },
    { club: { balanceUsedCents: max } }, { club: { couponCents: -200 } }, { items: [] },
    { items: [{ ...cake, quantity: 0 }] }, { items: [{ ...cake, quantity: 2, unitPriceCents: max }] }
  ]) {
    assert.throws(() => report([order(patch)]), { code: 'OPS_DATA_INVALID' });
  }
  assert.throws(() => report([order({ totalPriceCents: max }), order()]), { code: 'OPS_DATA_INVALID' });
});
