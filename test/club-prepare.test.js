'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { CATALOG, giftId, promoId } = require('../backend/club/benefitService/catalog');
const { database } = require('../backend/postgres/adapter/mini-pg');
const { prepare } = require('../scripts/prepare-club');

const secret = randomBytes(32).toString('hex');
const now = Date.now();
const expiresAt = now + 86400000;

function fixture() {
  return {
    inventory: CATALOG.map(({ _id }, i) => ({ id: _id, stock: i })).reverse(),
    promos: [{ code: 'Promo_TEST', offerId: 'tea5', stock: 10, expiresAt }],
    gifts: [{ cardNo: 'Card-TEST', pin: 'TestPin77', amountCents: 1234, expiresAt }]
  };
}

test('七项库存按编号匹配，允许显式零库存。仅准备目录时无需密钥', () => {
  const { inventory } = fixture();
  const result = prepare({ inventory });
  assert.equal(result.schema, 'sugar_half');
  assert.equal(result.mode, 'insert-only');
  assert.deepEqual(result.mp_public_config, []);
  assert.deepEqual(result.mp_scores_store, CATALOG.map(({ _id, ...item }, stock) => ({
    id: _id, body: { ...item, stock, status: 1, redeemCount: 0 }
  })));
});

test('拒绝缺项、重复、旧编号、额外价格及不合法库存', () => {
  const { inventory } = fixture();
  assert.throws(() => prepare({ inventory: inventory.slice(1) }));
  assert.throws(() => prepare({ inventory: [...inventory, inventory[1]] }));
  for (const patch of [{ id: inventory[1].id }, { id: 'scores_001' }, { requiredScores: 1 },
    { stock: undefined }, { stock: -1 }, { stock: 1.1 }, { stock: '3' }, { stock: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.throws(() => prepare({ inventory: [{ ...inventory[0], ...patch }, ...inventory.slice(1)] }));
  }
});

test('派生标识与权益服务一致，清单及 PostgreSQL 模拟 add 操作严格对应', async () => {
  const input = fixture();
  const result = prepare(input, secret, now);
  const [promo, gift] = result.mp_public_config;
  assert.equal(promo.id, promoId('PROMO_TEST', secret));
  assert.equal(gift.id, giftId('CARD-TEST', 'TestPin77', secret));
  assert.equal(promo.body.offerId, 'tea5');
  assert.equal(promo.body.stock, 10);
  assert.equal(gift.body.amountCents, 1234);
  for (const row of [promo, gift]) {
    assert.equal(row.body.published, false);
    assert.equal(row.body.status, 'ACTIVE');
    assert.equal(row.body.expiresAt, expiresAt);
  }
  const output = JSON.stringify(result);
  for (const value of [secret, 'Card-TEST', 'CARD-TEST', 'TestPin77', 'Promo_TEST', 'PROMO_TEST']) {
    assert.equal(output.includes(value), false);
  }
  const ops = [];
  const db = database(['scores_store', 'public_config'], async batch => {
    ops.push(...batch.ops);
    return batch.ops.map(op => op.id);
  });
  for (const table of ['mp_scores_store', 'mp_public_config']) {
    for (const row of result[table]) {
      assert.equal(Object.hasOwn(row.body, '_id'), false);
      await db.collection(table.slice(3)).add({ data: { _id: row.id, ...row.body } });
      assert.deepEqual(ops.at(-1), { table, action: 'add', id: row.id, body: row.body });
    }
  }
  assert.equal(ops.length, 9);
});

test('不接受弱配置、过期时间、错误卡券或同批重复凭据', () => {
  for (const key of [undefined, 'short', ' '.repeat(36)]) assert.throws(() => prepare(fixture(), key));
  for (const patch of [{ code: 'bad' }, { offerId: 'all' }, { expiresAt: now }, { stock: 0 }, { stock: 1.2 }]) {
    const input = fixture();
    Object.assign(input.promos[0], patch);
    assert.throws(() => prepare(input, secret, now));
  }
  for (const patch of [{ cardNo: 'bad' }, { pin: 'bad' }, { amountCents: 1.1 }, { amountCents: 0 },
    { expiresAt: String(expiresAt) }, { expiresAt: now - 1 }, { status: 'BOUND' }]) {
    const input = fixture();
    Object.assign(input.gifts[0], patch);
    assert.throws(() => prepare(input, secret, now));
  }
  const input = fixture();
  input.promos.push({ ...input.promos[0], code: 'PROMO_TEST' });
  assert.throws(() => prepare(input, secret, now), /重复优惠码/);
  input.promos.pop();
  input.gifts.push({ ...input.gifts[0], cardNo: 'CARD-TEST', pin: 'DifferentPin' });
  assert.throws(() => prepare(input, secret, now), /重复卡号/);
});

test('命令行默认只校验，显式导出拒绝覆盖，错误和日志不回显敏感输入', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'club-prepare-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const filename = path.join(cwd, 'plan.json');
  const cli = path.resolve(__dirname, '../scripts/prepare-club.js');
  const valid = JSON.stringify(fixture());
  function run(input, ...args) {
    const result = spawnSync(process.execPath, [cli, '-', ...args], {
      input, encoding: 'utf8', cwd, windowsHide: true, env: { ...process.env, MP_CLUB_SECRET: secret }
    });
    const output = result.stdout + result.stderr;
    for (const value of ['TestPin77', 'Promo_TEST', 'Card-TEST', secret]) assert.equal(output.includes(value), false);
    return result.status;
  }
  assert.equal(run(valid), 0);
  assert.equal(run('TestPin77', '--output', filename), 1);
  assert.equal(run(valid, '--apply'), 1);
  assert.deepEqual(fs.readdirSync(cwd), []);
  assert.equal(run(valid, '--output', filename), 0);
  const result = fs.readFileSync(filename, 'utf8');
  assert.equal(JSON.parse(result).mp_public_config.length, 2);
  assert.equal(run(JSON.stringify({ inventory: fixture().inventory }), '--output', filename), 1);
  assert.equal(fs.readFileSync(filename, 'utf8'), result);
});
