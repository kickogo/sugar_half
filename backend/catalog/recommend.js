'use strict';

const legacy = require('./base-index');
const cloud = require('./mini-sdk');
const { normalizeGoods } = require('./core');
const { readPairings } = require('./pairing-config');
const { rankPairings, isAddonProduct, isPreferenceOrder, validGoodsId } = require('./cart-pairings');
const categories = require('./catalog-categories');
const { PAID_STATUSES } = require('./collection-core');
const { normalizeSpecOptions } = require('./goods-spec');

const db = cloud.database();
const HISTORY_LIMIT = 20;
const HISTORY_PAGES = 5;
const POPULAR_PAGES = 3;

// 老订单可能没有支付模式或退款字段。按本人、已支付状态分页，退款和测试单不占偏好名额。
async function recentOrders(openid) {
  const orders = [];
  const cmd = db.command;
  const owner = { _openid: openid, status: cmd.in(PAID_STATUSES) };
  let criteria = owner;
  // 大量退款或测试订单时也只查最近五页，保留已找到的偏好，其余位置由热销补足。
  for (let page = 0; page < HISTORY_PAGES; page++) {
    const { data } = await db.collection('orders').where(criteria)
      .orderBy('createdAt', 'desc').orderBy('_id', 'desc').limit(HISTORY_LIMIT).get();
    for (const order of data) {
      if (isPreferenceOrder(order)) {
        orders.push(order);
        if (orders.length === HISTORY_LIMIT) return orders;
      }
    }
    const last = data.at(-1);
    if (data.length < HISTORY_LIMIT || !Number.isSafeInteger(last.createdAt)) break;
    criteria = cmd.and([owner, cmd.or([
      { createdAt: cmd.lt(last.createdAt) },
      { createdAt: last.createdAt, _id: cmd.lt(last._id) }
    ])]);
  }
  return orders;
}

async function byIds(ids) {
  const keys = [...ids].filter(validGoodsId);
  const result = [];
  for (let i = 0; i < keys.length; i += 100) {
    const batch = keys.slice(i, i + 100);
    const { data } = await db.collection('goods').where({ status: 1, _id: db.command.in(batch) }).limit(batch.length).get();
    result.push(...data);
  }
  return result;
}

function candidate(row, promos) {
  if (row.status !== 1 || row.archived || !validGoodsId(row._id)) return null;
  let dto;
  try { dto = normalizeGoods(row); }
  catch (_) { return null; } // 跳过缺少名称或价格无效的旧记录，不能阻断其余商品。
  // 仅允许无损的旧元价转换，避免空值被映射成零元，或失效分价被其他字段覆盖。
  if (row.priceCents == null ? row.price !== dto.price : row.priceCents !== dto.priceCents) return null;
  if (!dto.specConfig || Object.values(normalizeSpecOptions(dto.specConfig)).some(options => !options.length)) return null;
  const addonEnabled = promos.has(row._id) && isAddonProduct(row);
  if (addonEnabled) dto.addonPriceCents = row.addonPriceCents;
  return { ...dto, dto, status: 1, addonEnabled, buyCount: Number.isSafeInteger(row.buyCount) ? row.buyCount : 0 };
}

async function cartItems(openid) {
  const { config } = await readPairings(db);
  if (!config.enabled) return [];
  const [{ data: cart }, orders] = await Promise.all([
    db.collection('cart').where({ _openid: openid }).limit(1000).get(),
    recentOrders(openid)
  ]);
  const cartIds = new Set(cart.map(row => row.goodsId));
  const historyIds = new Set(orders.flatMap(order => order.items.map(item => item?.goodsId)));
  const excluded = new Set([...cartIds, ...config.rules.map(rule => rule.goodsId)]);
  const wanted = new Set([...excluded, ...historyIds]);
  // 与结算的 club.addons 使用相同的活动开关、候选上限和价格条件。
  const offer = cart.length && process.env.MP_CLUB_ENABLED === 'true';
  const pool = Math.min(100, config.limit + config.rules.length + cartIds.size + 8);
  const popular = criteria => db.collection('goods').where(criteria)
    .orderBy('buyCount', 'desc').orderBy('_id', 'asc').limit(pool).get();
  const [direct, { data: hot }, { data: specials }] = await Promise.all([
    byIds(wanted), popular({ status: 1 }),
    offer ? db.collection('goods').where({ status: 1, addonEnabled: true }).limit(20).get() : { data: [] }
  ]);
  const promos = new Set(specials.filter(isAddonProduct).map(row => row._id));
  const goods = new Map();
  function collect(rows) {
    for (const row of rows) {
      if (goods.has(row._id)) continue;
      const value = candidate(row, promos);
      if (value) goods.set(row._id, value);
    }
  }
  collect(direct);
  collect(specials);
  // 大批旧规格失效时，继续按销量及商品 ID 补足可用项。每个范围至多读三页。
  async function fillPopular(filter, rows) {
    const cmd = db.command;
    let remaining = config.limit;
    for (let page = 1; ; page++) {
      collect(rows);
      for (const row of rows) if (goods.has(row._id) && !excluded.has(row._id)) remaining--;
      const last = rows.at(-1);
      if (remaining <= 0 || rows.length < pool || page >= POPULAR_PAGES || !Number.isSafeInteger(last.buyCount)) return;
      const after = cmd.or([
        { buyCount: cmd.lt(last.buyCount) },
        { buyCount: last.buyCount, _id: cmd.gt(last._id) }
      ]);
      rows = (await popular(cmd.and([filter, after]))).data;
    }
  }
  // 低销量分类可能进不了全店热销池，仅补查有本人有效购买记录的分类。
  const purchased = new Set([...historyIds].map(id => goods.get(id)?.category).filter(Boolean));
  const groups = categories.filter(row => purchased.has(row.id));
  await Promise.all([
    fillPopular({ status: 1 }, hot),
    ...groups.map(async row => {
      const filter = { status: 1, category: row.id };
      await fillPopular(filter, (await popular(filter)).data);
    })
  ]);
  const items = rankPairings({ config, goods: [...goods.values()], cart, orders });
  return items.map(row => row.dto);
}

const paired = cloud.protect(async event => {
  if (Object.keys(event).some(key => !['scene', 'userInfo', 'tcbContext'].includes(key))) {
    return { success: false, code: 'INVALID_QUERY', errMsg: '搭配购买请求无效' };
  }
  try {
    const openid = cloud.getWXContext().OPENID;
    if (!openid) return { success: false, code: 'UNAUTHENTICATED', errMsg: '无法获取用户身份' };
    return { success: true, data: await cartItems(openid) };
  } catch (_) {
    console.error('[云函数] [getRecommendGoods] 购物车搭配读取失败', { code: 'INTERNAL_ERROR' });
    return { success: false, code: 'INTERNAL_ERROR', errMsg: '搭配商品加载失败，请稍后重试' };
  }
});

// 普通推荐仍使用原有入口，保持首页热销和上新两个分区的响应结构。
exports.main = (event, context) => event?.scene === 'cart' ? paired(event) : legacy.main(event, context);
