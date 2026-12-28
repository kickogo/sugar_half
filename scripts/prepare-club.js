'use strict';

// 只在本地校验并生成首次导入清单。绝不连接数据库，错误不回显输入。
const fs = require('node:fs');
const { CATALOG, OFFERS, giftId, promoId } = require('../backend/club/benefitService/catalog');

class InputError extends Error {}
function check(valid, message) {
  if (!valid) throw new InputError(message);
}

function fields(value, allowed) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key));
}

function prepare(input, secret, now = Date.now()) {
  check(fields(input, ['inventory', 'promos', 'gifts']), '输入只接受 inventory、promos 和 gifts');
  const { inventory, promos = [], gifts = [] } = input;
  check(Array.isArray(inventory) && inventory.length === CATALOG.length, '必须逐项提供七档库存');
  const stock = new Map();
  for (const item of inventory) {
    check(fields(item, ['id', 'stock']) && CATALOG.some(row => row._id === item.id) && !stock.has(item.id),
      '商品编号不在目录中、重复或含额外字段');
    check(Number.isSafeInteger(item.stock) && item.stock >= 0, '库存必须为非负安全整数');
    stock.set(item.id, item.stock);
  }
  const store = CATALOG.map(({ _id: id, ...item }) => ({
    id, body: { ...item, stock: stock.get(id), status: 1, redeemCount: 0 }
  }));

  check(Array.isArray(promos) && Array.isArray(gifts), 'promos 和 gifts 必须为数组');
  if (promos.length || gifts.length) {
    check(typeof secret === 'string' && secret.trim().length >= 32, '请通过环境变量配置至少 32 个字符的 MP_CLUB_SECRET');
  }
  const config = [];
  const codes = new Set();
  const cards = new Set();
  function add(id, expiresAt, data) {
    check(Number.isSafeInteger(expiresAt) && expiresAt > now && expiresAt <= 8640000000000000,
      '卡券到期时间必须为未来的毫秒时间戳');
    config.push({ id, body: {
      version: 1, published: false, content: {}, featureFlags: {}, updatedAt: now,
      status: 'ACTIVE', expiresAt, ...data
    } });
  }

  for (const promo of promos) {
    check(fields(promo, ['code', 'offerId', 'stock', 'expiresAt']) && typeof promo.code === 'string' &&
      /^[a-zA-Z0-9_-]{4,32}$/.test(promo.code), '优惠码格式错误或含额外字段');
    check(OFFERS.some(item => item.id === promo.offerId), '优惠码券种无效');
    check(Number.isSafeInteger(promo.stock) && promo.stock > 0, '优惠码库存必须为正安全整数');
    const id = promoId(promo.code, secret);
    check(!codes.has(id), '同一批次包含重复优惠码');
    codes.add(id);
    add(id, promo.expiresAt, { offerId: promo.offerId, stock: promo.stock });
  }

  for (const gift of gifts) {
    check(fields(gift, ['cardNo', 'pin', 'amountCents', 'expiresAt']) &&
      typeof gift.cardNo === 'string' && /^[a-zA-Z0-9-]{6,32}$/.test(gift.cardNo) &&
      typeof gift.pin === 'string' && /^[a-zA-Z0-9]{6,32}$/.test(gift.pin), '礼品卡格式错误或含额外字段');
    check(Number.isSafeInteger(gift.amountCents) && gift.amountCents > 0, '礼品卡金额必须为正安全整数，单位为分');
    const card = gift.cardNo.toUpperCase();
    check(!cards.has(card), '同一批次包含重复卡号');
    cards.add(card);
    add(giftId(card, gift.pin, secret), gift.expiresAt, { amountCents: gift.amountCents });
  }

  return { schema: 'sugar_half', mode: 'insert-only', mp_scores_store: store, mp_public_config: config };
}

function main(args) {
  const [source, option, target] = args;
  check(source && (args.length === 1 || (args.length === 3 && option === '--output' && target)),
    '用法 node scripts/prepare-club.js <输入文件或 -> [--output 新文件]');
  let input;
  try {
    const raw = fs.readFileSync(source === '-' ? 0 : source, 'utf8');
    input = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new InputError('无法读取输入，请检查文件和 UTF-8 JSON 格式');
  }
  const plan = prepare(input, process.env.MP_CLUB_SECRET);
  if (target) {
    fs.writeFileSync(target, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  console.log(target ? '已生成本地清单' : '校验通过，未写文件',
    '商品', plan.mp_scores_store.length, '卡券配置', plan.mp_public_config.length);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (error instanceof InputError) console.error(error.message);
    else if (error.code === 'EEXIST') console.error('目标文件已存在，拒绝覆盖');
    else console.error('清单生成失败，请检查本地文件权限');
    process.exitCode = 1;
  }
}

module.exports = { prepare };
