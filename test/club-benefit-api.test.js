'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { randomBytes } = require('node:crypto');
const { createDb } = require('./helpers/club-db');
const { CATALOG, giftId, promoId } = require('../backend/club/benefitService/catalog');
const bundle = require('../scripts/build-club').assemble().get('mp_benefitService');
const now = Date.UTC(2026, 11, 28);
const redeem = { requestId: 'redeem-001', scoreItemId: 'club_003' };
const gift = { requestId: 'bind-gift-001', cardNo: 'TS-TEST-123', pin: 'TestPin777' };
const promo = { requestId: 'promo-001', code: 'TEA_TEST' };
const claim = { requestId: 'claim-001', offerId: 'all' };

// 直接测试组装后的候选入口。只注入本地事务、身份、时钟和测试专用密钥。
function fixture() {
  const env = { MP_CLUB_ENABLED: 'true', FEATURE_STAFF_ENABLED: 'true', MP_CLUB_SECRET: randomBytes(32).toString('hex') };
  const db = createDb({
    users: [{ _id: 'u1', _openid: 'alice', scores: 1380, growth: 60, balanceCents: 125 }],
    roles: [{ _id: 's1', _openid: 'staff', role: 'admin' }],
    scores_store: [
      ...CATALOG.map(item => ({ ...item, stock: 5, status: 1, redeemCount: 0 })),
      { _id: 'scores_001', title: '旧权益', status: 1, requiredScores: 100, stock: 5 }
    ],
    public_config: [
      { _id: giftId(gift.cardNo, gift.pin, env.MP_CLUB_SECRET), status: 'ACTIVE', expiresAt: now + 86400000, amountCents: 5000 },
      { _id: promoId(promo.code, env.MP_CLUB_SECRET), status: 'ACTIVE', expiresAt: now + 86400000, stock: 1, offerId: 'tea5' }
    ]
  });
  let actor, time = now;
  const logs = [];
  const logger = { log: (...args) => logs.push(args), error: (...args) => logs.push(args) };
  const sdk = { init() {}, protect: fn => fn, database: () => db, getWXContext: () => ({ OPENID: actor }) };
  const cache = new Map([['./mini-sdk', sdk]]);
  function load(name) {
    if (!name.startsWith('.')) return require(name);
    if (cache.has(name)) return cache.get(name);
    const filename = name.slice(2) + '.js';
    const module = { exports: {} };
    const run = vm.compileFunction(bundle.get(filename), ['module', 'exports', 'require', 'process', 'console', 'Date'], { filename });
    run(module, module.exports, load, { env }, logger, { now: () => time });
    cache.set(name, module.exports);
    return module.exports;
  }
  const { main } = load('./index');
  function request(action, event = {}, user = 'alice') {
    actor = user;
    return main({ action, ...event });
  }
  async function ok(...args) {
    const response = await request(...args);
    assert.equal(response.success, true, JSON.stringify(response));
    return response.data;
  }
  async function rejected(code, ...args) {
    const response = await request(...args);
    assert.equal(response.success, false);
    assert.equal(response.code, code);
  }
  return { db, rows: db.rows, env, logs, request, ok, rejected, advance: ms => { time += ms; } };
}

test('会员开关关闭时保留旧目录和旧兑换，隔离新商品和新接口', async () => {
  const { env, ok, rejected } = fixture();
  delete env.MP_CLUB_ENABLED;
  assert.deepEqual(await ok('club.summary'), { enabled: false });
  await rejected('CLUB_DISABLED', 'club.claim', claim);
  await rejected('ITEM_UNAVAILABLE', 'redeem', redeem);
  assert.deepEqual((await ok('listStore')).items.map(item => item._id), ['scores_001']);
  const legacyItem = { ...redeem, scoreItemId: 'scores_001' };
  const result = await ok('redeem', legacyItem);
  assert.equal(result.remainingScores, 1280);
  assert.match(result.benefitCode, /^TS[0-9A-F]{24}$/);
  assert.deepEqual(await ok('redeem', legacyItem), result);
});

test('历史券码不补位不改写，重试仍返回原值并可按原码核销', async () => {
  const { rows, env, ok } = fixture();
  env.MP_CLUB_ENABLED = 'false';
  const result = { benefitCode: 'TSD7ABCDF12A3456789012', status: 'ACTIVE', expiresAt: now + 60000 };
  rows('benefits').push({ _id:'old', _openid:'alice', createdAt:now, ...result });
  rows('benefit_redemptions').push({ _openid:'alice', requestId:redeem.requestId, result });
  assert.deepEqual(await ok('redeem', { ...redeem, scoreItemId:'scores_001' }), result);
  assert.equal(rows('users')[0].scores, 1380);
  env.MP_CLUB_ENABLED = 'true';
  assert.equal((await ok('listBenefits')).items[0].benefitCode, result.benefitCode);
  assert.equal((await ok('redeemBenefit', {benefitCode:result.benefitCode}, 'staff')).status, 'USED');
});

test('账户隔离、登录、异常会员数据和不可覆盖的服务端价格', async () => {
  const { ok, rejected, rows } = fixture();
  await rejected('UNAUTHENTICATED', 'club.summary', {}, '');
  await rejected('FORBIDDEN_ACTION', 'club.unknown');
  await rejected('INVALID_ARGUMENT', 'club.summary', { _openid: 'alice' }, 'bob');
  await rejected('INVALID_ARGUMENT', 'redeem', { ...redeem, requiredScores: 1 });
  await rejected('INVALID_ARGUMENT', 'redeem', { ...redeem, requestId: 'bad' });
  await rejected('ADJUST_DISABLED', 'adjust', { targetOpenid: 'alice', delta: 1, reason: '管理员调整' }, 'staff');
  assert.equal((await ok('club.summary', { userInfo: { openId: 'alice' } }, 'bob')).scores, 0);
  assert.equal(rows('users').length, 1);
  assert.equal((await ok('club.summary')).level, 3);
  rows('users')[0].memberStatus = 'SUSPENDED';
  await rejected('MEMBER_INACTIVE', 'redeem', redeem);
  await rejected('MEMBER_INACTIVE', 'club.claim', claim);
  rows('users').push({ _id: 'copy', _openid: 'alice' });
  await rejected('CLUB_DUPLICATE', 'club.summary');
  assert.equal(rows('benefits').length, 0);
});

test('七档规则分页、损坏配置、售罄和积分不足', async () => {
  const { ok, rejected, rows } = fixture();
  const first = await ok('listStore', { pageSize: 4 });
  const last = await ok('listStore', { cursor: first.nextCursor, pageSize: 4 });
  const list = [...first.items, ...last.items];
  assert.deepEqual(list.map(row => row.requiredScores), [1380, 100, 600, 1200, 10688, 3588, 750]);
  assert.deepEqual(list.map(row => row.minSpendCents), [0, 0, 10000, 19800, 0, 0, 0]);
  assert.equal(last.hasMore, false);
  await rejected('INVALID_CURSOR', 'listStore', { cursor: '{}' });
  await rejected('INVALID_QUERY', 'listStore', { pageSize: 51 });
  await rejected('ITEM_UNAVAILABLE', 'redeem', { ...redeem, scoreItemId: 'scores_001' });
  await rejected('INSUFFICIENT_SCORES', 'redeem', { ...redeem, scoreItemId: 'club_005' });
  const item = rows('scores_store')[2];
  item.stock = 0;
  await rejected('OUT_OF_STOCK', 'redeem', redeem);
  item.stock = 2;
  item.requiredScores = 1;
  await rejected('ITEM_UNAVAILABLE', 'redeem', redeem);
  assert.equal((await ok('listStore')).items.length, 6);
  assert.equal(rows('users')[0].scores, 1380);
});

test('并发兑换与重试只能扣一次，过期批次不可用，兑换请求不能变更商品', async () => {
  const { request, rows, ok, rejected } = fixture();
  rows('users')[0].scoreLots = [{ amount: 20, expiresAt: now }, { amount: 720, expiresAt: now + 5000 }];
  const results = await Promise.all([request('redeem', redeem), request('redeem', redeem)]);
  const success = results.find(row => row.success);
  assert.equal(success.data.remainingScores, 760);
  const replay = await request('redeem', redeem);
  assert.equal(replay.idempotent, true);
  assert.deepEqual(replay.data, success.data);
  await rejected('REQUEST_CONFLICT', 'redeem', { ...redeem, scoreItemId: 'club_002' });
  assert.deepEqual(rows('users')[0].scoreLots, [{ amount: 120, expiresAt: now + 5000 }]);
  assert.equal(rows('scores_store')[2].stock, 4);
  assert.equal(rows('scores_store')[2].redeemCount, 1);
  assert.equal(rows('benefits').length, 1);
  assert.equal(rows('benefit_redemptions').length, 1);
  assert.deepEqual(rows('scores_log').map(row => row.scoresChange), [-20, -600]);
  const issued = (await ok('listBenefits')).items[0];
  assert.equal(issued.itemSnapshot.faceValue, 15);
  assert.equal(issued.title, '15元代金券');
  assert.equal(issued.itemSnapshot.minSpendCents, 10000);
  assert.equal(issued.benefitCode, success.data.benefitCode);
  assert.match(issued.benefitCode, /^TS[0-9A-F]{24}$/);
  assert.equal((await ok('listBenefits', {}, 'bob')).items.length, 0);
});

test('发券后末笔写入异常会撤销余额、库存、流水和发券', async () => {
  const { db, rows, rejected } = fixture();
  const begin = db.startTransaction;
  db.startTransaction = async () => {
    const tx = await begin();
    const collection = tx.collection;
    tx.collection = table => {
      const query = collection(table);
      if (table === 'idempotency_records') query.add = async () => { throw new Error('failed'); };
      return query;
    };
    return tx;
  };
  await rejected('CLUB_FAILED', 'redeem', redeem);
  assert.equal(rows('scores_store')[2].stock, 5);
  assert.equal(rows('users')[0].scores, 1380);
  for (const table of ['benefits', 'scores_log', 'benefit_redemptions', 'idempotency_records']) {
    assert.equal(rows(table).length, 0);
  }
});

test('同时间戳的积分及历史券可连续翻页，只输出本人的必要字段', async () => {
  const { rows, ok, rejected } = fixture();
  for (const table of ['scores_log', 'benefits']) {
    for (const id of ['a', 'b', 'c', 'd']) {
      rows(table).push({ _id: id, _openid: id === 'c' ? 'bob' : 'alice', createdAt: now, scoresChange: 5,
        status: 'ACTIVE', expiresAt: now, itemSnapshot: { title: '历史券', pin: 'hidden' }, operatorHash: 'hidden',
        requestId: 'hidden', address: 'hidden', redeemedBy: 'hidden' });
    }
    const action = table === 'benefits' ? 'listBenefits' : 'club.ledger';
    const first = await ok(action, { pageSize: 2 });
    const second = await ok(action, { pageSize: 2, cursor: first.nextCursor });
    const all = [...first.items, ...second.items];
    assert.deepEqual(all.map(row => row._id), ['d', 'b', 'a']);
    assert.equal(second.hasMore, false);
    assert.doesNotMatch(JSON.stringify(all), /hidden|_openid/);
    if (table === 'benefits') {
      assert.equal(first.items[0].status, 'EXPIRED');
      assert.equal(first.items[0].itemSnapshot.title, '历史券');
    }
    await rejected('INVALID_CURSOR', action, { cursor: 'a'.repeat(513) });
  }
});

test('优惠码与新人券共享领取次数，全部领取不含单独福利券', async () => {
  const { rows, ok, request, rejected } = fixture();
  assert.deepEqual((await ok('club.promo', promo)).offerIds, ['tea5']);
  assert.equal((await request('club.promo', promo)).idempotent, true);
  assert.equal(rows('public_config')[1].stock, 0);
  await rejected('PROMO_UNAVAILABLE', 'club.promo', promo, 'bob');
  assert.deepEqual((await ok('club.claim', claim)).offerIds, ['welcome15', 'welcome30']);
  assert.equal((await request('club.claim', claim)).idempotent, true);
  const codes = rows('benefits').map(row => row.benefitCode);
  assert.equal(new Set(codes).size, 3);
  for (const code of codes) assert.match(code, /^TS[0-9A-F]{24}$/);
  await rejected('ALREADY_CLAIMED', 'club.claim', { ...claim, requestId: 'claim-002' });
  await rejected('INVALID_ARGUMENT', 'club.claim', { ...claim, offerId: 'fake' });
  const summary = await ok('club.summary');
  assert.deepEqual(summary.offers.map(item => item.claimed), [true, true, true, false]);
  assert.equal((await ok('club.claim', { requestId: 'claim-003', offerId: 'welfare59' })).claimed, 1);
  assert.equal(rows('benefits').length, 4);
  assert.equal(rows('benefits')[3].itemSnapshot.faceValue, 59.9);
});

test('已领下午茶券时不扣码库存，新人券不能重领', async () => {
  const { rows, ok, rejected } = fixture();
  assert.equal((await ok('club.claim', claim)).claimed, 3);
  await rejected('ALREADY_CLAIMED', 'club.promo', promo);
  assert.equal(rows('public_config')[1].stock, 1);
  await rejected('ALREADY_CLAIMED', 'club.claim', { requestId: 'claim-002', offerId: 'tea5' });
  assert.equal((await ok('club.claim', claim, 'bob')).claimed, 3);
});

test('礼品卡只能入账一次，绑定记录按身份隔离，日志和持久化数据不含卡密', async () => {
  const { rows, request, ok, rejected, logs } = fixture();
  const parallel = await Promise.all([request('club.bindGift', gift), request('club.bindGift', gift)]);
  assert.equal(parallel.find(response => response.success).data.balanceCents, 5125);
  assert.equal((await request('club.bindGift', gift)).idempotent, true);
  await rejected('REQUEST_CONFLICT', 'club.bindGift', { ...gift, pin: 'ChangedPin' });
  await rejected('GIFT_UNAVAILABLE', 'club.bindGift', gift, 'bob');
  await rejected('GIFT_UNAVAILABLE', 'club.bindGift', { ...gift, requestId: 'bind-gift-002' });
  assert.equal(rows('public_config')[0].status, 'BOUND');
  assert.equal(rows('users')[0].balanceCents, 5125);
  const summary = await ok('club.summary');
  assert.deepEqual(summary.gifts, [{ title: '甜讯礼品卡', amountCents: 5000, createdAt: now }]);
  assert.deepEqual((await ok('club.summary', {}, 'bob')).gifts, []);
  const data = JSON.stringify([rows('idempotency_records'), rows('public_config'), summary, logs]);
  for (const value of [gift.cardNo, gift.pin, 'ChangedPin', gift.requestId, 'alice']) assert.equal(data.includes(value), false);
});

test('错误卡密按用户和操作限制次数，无效卡密不会创建用户', async () => {
  const { rows, ok, rejected, advance } = fixture();
  for (let i = 0; i < 5; i++) await rejected('GIFT_UNAVAILABLE', 'club.bindGift', { ...gift, pin: 'Incorrect' }, 'bob');
  await rejected('TOO_MANY_ATTEMPTS', 'club.bindGift', gift, 'bob');
  assert.equal(rows('users').length, 1);
  assert.equal(rows('public_config')[0].status, 'ACTIVE');
  assert.equal((await ok('club.promo', promo, 'bob')).claimed, 1);
  await rejected('GIFT_UNAVAILABLE', 'club.bindGift', { ...gift, pin: 'Incorrect' });
  advance(600000);
  assert.equal((await ok('club.bindGift', gift, 'bob')).balanceCents, 5000);
});

test('无服务端密钥及卡券已过期时拒绝发放', async () => {
  const { rows, env, rejected } = fixture();
  rows('public_config')[0].expiresAt = now;
  rows('public_config')[1].expiresAt = now;
  await rejected('GIFT_UNAVAILABLE', 'club.bindGift', gift);
  await rejected('PROMO_UNAVAILABLE', 'club.promo', promo);
  delete env.MP_CLUB_SECRET;
  await rejected('CLUB_NOT_CONFIGURED', 'club.code', { requestId: 'code-0001' });
  await rejected('CLUB_NOT_CONFIGURED', 'club.bindGift', gift);
  await rejected('CLUB_NOT_CONFIGURED', 'club.promo', promo);
  assert.equal(rows('users')[0].balanceCents, 125);
});

test('会员码刷新、过期、单次核验、门店权限和重试', async () => {
  const { rows, ok, request, rejected, advance, env, logs } = fixture();
  const first = await ok('club.code', { requestId: 'code-0001' });
  assert.match(first.token, /^\d{12}$/);
  assert.equal(first.expiresAt, now + 30000);
  assert.deepEqual(await ok('club.code', { requestId: 'code-0001' }), first);
  const second = await ok('club.code', { requestId: 'code-0002' });
  const verification = { requestId: 'verify-001', token: second.token };
  await rejected('CODE_INVALID', 'club.code', { requestId: 'code-0001' });
  await rejected('CODE_INVALID', 'club.verify', { ...verification, token: first.token }, 'staff');
  await rejected('FORBIDDEN', 'club.verify', verification);
  env.FEATURE_STAFF_ENABLED = 'false';
  await rejected('FORBIDDEN', 'club.verify', verification, 'staff');
  env.FEATURE_STAFF_ENABLED = 'true';
  rows('roles').push({ _id: 's2', _openid: 'staff', role: 'admin' });
  await rejected('FORBIDDEN', 'club.verify', verification, 'staff');
  rows('roles').pop();
  assert.deepEqual(await ok('club.verify', verification, 'staff'), { verified: true, level: 3 });
  assert.equal((await request('club.verify', verification, 'staff')).idempotent, true);
  await rejected('CODE_INVALID', 'club.verify', { ...verification, requestId: 'verify-002' }, 'staff');
  await rejected('CODE_INVALID', 'club.code', { requestId: 'code-0002' });
  const third = await ok('club.code', { requestId: 'code-0003' });
  advance(30000);
  await rejected('CODE_INVALID', 'club.verify', { requestId: 'verify-003', token: third.token }, 'staff');
  const persisted = JSON.stringify([rows('idempotency_records'), logs]);
  for (const item of [first, second, third]) assert.equal(persisted.includes(item.token), false);
});

test('核验会员码只确认身份，不改变任一账户积分或积分流水', async () => {
  const { rows, ok } = fixture();
  rows('users').push({ _id: 'u2', _openid: 'bob', scores: 920, growth: 15, balanceCents: 0 });
  const before = rows('users').map(({ _openid, scores }) => [_openid, scores]);
  const { token } = await ok('club.code', { requestId: 'code-points-001' }, 'alice');

  const verified = await ok('club.verify', { requestId: 'verify-points-001', token }, 'staff');

  assert.deepEqual(verified, { verified: true, level: 3 });
  assert.deepEqual(rows('users').map(({ _openid, scores }) => [_openid, scores]), before);
  assert.equal(rows('scores_log').length, 0);
  assert.equal(rows('score_ledgers').length, 0);
});

test('会员出示码后被停用时，门店不能继续核验', async () => {
  const { rows, ok, rejected } = fixture();
  const { token } = await ok('club.code', { requestId: 'code-0001' });
  rows('users')[0].memberStatus = 'SUSPENDED';
  await rejected('CODE_INVALID', 'club.verify', { requestId: 'verify-001', token }, 'staff');
});

test('门店核销按唯一角色及唯一有效券校验，拒绝二次核销', async () => {
  const { rows, ok, rejected } = fixture();
  const { benefitCode } = await ok('redeem', redeem);
  await rejected('FORBIDDEN', 'redeemBenefit', { benefitCode });
  rows('benefits').push({ ...rows('benefits')[0], _id: 'duplicate' });
  await rejected('BENEFIT_NOT_FOUND', 'redeemBenefit', { benefitCode }, 'staff');
  rows('benefits').pop();
  assert.equal((await ok('redeemBenefit', { benefitCode }, 'staff')).status, 'USED');
  await rejected('BENEFIT_UNAVAILABLE', 'redeemBenefit', { benefitCode }, 'staff');
});

const offer = {id:'tea5', title:'午后甜点券', faceCents:888, minSpendCents:2880, enabled:true,
  version:0, days:7, reason:'下午茶活动', requestId:'edit-offer-001'};

test('营销接口逐次鉴权，拒绝伪造身份、重复角色、越权发卡及停用工作台', async () => {
  const {ok, rejected, rows, env} = fixture();
  await rejected('FORBIDDEN','ops.members');
  await rejected('OPS_INVALID','ops.members',{role:'super_admin'},'staff');
  await rejected('FORBIDDEN','ops.issueGift',{amountCents:500,days:30,requestId:'card-001',reason:'赠礼'},'staff');
  await rejected('FORBIDDEN','ops.status',{requestId:'pause-001',reason:'暂停'},'staff');
  assert.equal((await ok('ops.members',{},'staff')).items.length,1);
  rows('roles').push({_id:'s2',_openid:'staff',role:'super_admin'});
  await rejected('FORBIDDEN','ops.members',{},'staff');
  env.FEATURE_STAFF_ENABLED='false';
  await rejected('FORBIDDEN','ops.offers',{},'staff');
  env.MP_CLUB_ENABLED='false';
  await rejected('CLUB_DISABLED','ops.members',{},'staff');
  assert.equal(rows('audit_events').length,0);
});

test('活动配置和折扣快照隔离，停发对单领、券包及优惠码同时生效', async () => {
  const {ok, rejected, rows} = fixture();
  await ok('club.claim',{offerId:'tea5',requestId:'claim-bob-1'},'bob');
  await ok('ops.saveOffer',offer,'staff');
  const offerView = (await ok('club.summary')).offers.find(x=>x.id==='tea5');
  assert.equal(offerView.desc,'满28.8元可用');
  assert.equal(offerView.days,7);
  assert.equal(offerView.faceValue,8.88);
  await ok('club.claim',{offerId:'tea5',requestId:'claim-alice-1'});
  const [before,after] = rows('benefits');
  assert.equal(before.itemSnapshot.faceValue,5);
  assert.equal(before.expiresAt,now + 30 * 86400000);
  assert.equal(after.itemSnapshot.faceValue,8.88);
  assert.equal(after.expiresAt,now + 7 * 86400000);
  await ok('ops.saveOffer',{...offer,version:1,enabled:false,requestId:'edit-offer-002'},'staff');
  assert.equal((await ok('club.summary')).offers.length,3);
  assert.equal((await ok('listBenefits')).items[0].itemSnapshot.faceValue,8.88);
  await rejected('OFFER_UNAVAILABLE','club.claim',{offerId:'tea5',requestId:'claim-other-1'},'other');
  await rejected('OFFER_UNAVAILABLE','club.promo',promo,'other');
  assert.equal(rows('public_config').find(x => x.offerId === 'tea5').stock,1);
  assert.deepEqual((await ok('club.claim',claim,'other')).offerIds,['welcome15','welcome30']);
});

test('优惠参数、版本、幂等重试和审计写入在同一事务校验', async () => {
  const {ok, rejected, rows, db} = fixture();
  for (const patch of [{reason:' '},{requestId:'bad'},{enabled:1},{id:'x'},{faceCents:0},{days:0},
    {faceCents:10.5},{minSpendCents:-1},{title:' '},{days:366}]) {
    await rejected('OPS_INVALID','ops.saveOffer',{...offer,...patch},'staff');
  }
  const start = db.startTransaction;
  db.startTransaction = async () => {
    const tx = await start();
    const collection = tx.collection;
    tx.collection = name => name === 'audit_events' ? {add(){throw new Error('write failed');}} : collection(name);
    return tx;
  };
  await rejected('OPS_FAILED','ops.saveOffer',offer,'staff');
  assert.equal(rows('public_config').length,2);
  assert.equal(rows('idempotency_records').length,0);
  db.startTransaction = start;
  await ok('ops.saveOffer',offer,'staff');
  await ok('ops.saveOffer',offer,'staff');
  await rejected('REQUEST_CONFLICT','ops.saveOffer',{...offer,days:10},'staff');
  await rejected('OPS_CONFLICT','ops.saveOffer',{...offer,requestId:'offer-other'},'staff');
  assert.equal(rows('audit_events').length,1);
  assert.equal(rows('audit_events')[0].reason,offer.reason);
  assert.equal((await ok('ops.offers',{},'staff')).items[2].version,1);
  rows('roles')[0].role='customer';
  await rejected('FORBIDDEN','ops.saveOffer',offer,'staff');
});

test('发卡首次显示卡密，重试和查询只返回摘要，已绑定卡不能作废', async () => {
  const {ok,rows,rejected,logs} = fixture();
  rows('roles')[0].role='super_admin';
  const fields = {amountCents:28800,days:90,reason:'门店发行',requestId:'card-batch-01'};
  const issued = await ok('ops.issueGift',fields,'staff');
  const replay = await ok('ops.issueGift',fields,'staff');
  const [card] = (await ok('ops.gifts',{},'staff')).items;
  assert.equal(replay.replayed,true);
  assert.equal(card.last4,issued.cardNo.slice(-4));
  assert.equal(rows('audit_events').length,1);
  const bound = await ok('club.bindGift',{cardNo:issued.cardNo,pin:issued.pin,requestId:'customer-bind'});
  assert.equal(bound.balanceCents,28925);
  await rejected('OPS_GIFT_UNAVAILABLE','ops.voidGift',{id:card.id,version:card.version,reason:'作废',requestId:'card-void-01'},'staff');
  assert.equal((await ok('ops.gifts',{},'staff')).items[0].status,'BOUND');
  const saved = JSON.stringify([rows('public_config'),rows('audit_events'),rows('idempotency_records'),logs,replay,card]);
  for (const secret of [issued.cardNo,issued.pin]) assert.equal(saved.includes(secret),false);
});

test('后台积分、会员状态和兑换库存与顾客侧互通，旧版本不能覆盖兑换结果', async () => {
  const {ok,rejected,rows} = fixture();
  rows('roles')[0].role='super_admin';
  const detail = await ok('ops.member',{id:'u1'},'staff');
  const fields = {id:detail.id,version:detail.version,delta:20,reason:'门店补记',requestId:'grant-001'};
  await ok('ops.adjust',fields,'staff');
  await ok('ops.adjust',fields,'staff');
  assert.equal((await ok('club.summary')).scores,1400);
  const item = (await ok('ops.stock',{},'staff')).items[2];
  await ok('redeem',redeem);
  await rejected('OPS_CONFLICT','ops.saveStock',{id:item.id,version:item.version,
    stock:10,status:1,reason:'盘点',requestId:'stock-001'},'staff');
  assert.equal((await ok('ops.stock',{},'staff')).items[2].stock,4);
  const updated = await ok('ops.member',{id:'u1'},'staff');
  await ok('ops.status',{id:updated.id,version:updated.version,memberStatus:'SUSPENDED',
    reason:'核对会员',requestId:'pause-test'},'staff');
  await rejected('MEMBER_INACTIVE','club.claim',claim);
  assert.equal(rows('audit_events').length,2);
});

test('经营数据仅管理员可查，剔除测试支付，查询结束前撤权不返回汇总', async () => {
  const {ok,rows,rejected,db}=fixture();
  const options={days:7};
  await rejected('FORBIDDEN','ops.insights',options);
  await rejected('OPS_INVALID','ops.insights',{...options,openid:'staff'},'staff');
  await rejected('OPS_INVALID','ops.insights',{days:60},'staff');
  const order={paidAt:now-1,status:'PAID',totalPriceCents:18600,phone:'12345678901',_openid:'alice',
    items:[{goodsId:'cake-id',name:'慕斯',quantity:1,unitPriceCents:18600}]};
  rows('orders').push({...order,_id:'ok',paymentMode:'production'},{...order,_id:'demo',paymentMode:'test'});
  rows('users')[0].createdAt=now-1000;
  const report=await ok('ops.insights',options,'staff');
  assert.equal(report.current.netCents,18600);
  assert.equal(report.current.orderCount,1);
  assert.equal(report.current.newMembers,1);
  assert.doesNotMatch(JSON.stringify(report),/alice|12345678901|cake-id|_openid/);
  assert.equal(rows('audit_events').length,0);
  rows('roles')[0].role='super_admin';
  assert.equal((await ok('ops.insights',options,'staff')).current.orderCount,1);
  const original=db.collection;
  db.collection=name=>{
    if (name==='orders') rows('roles')[0].role='customer';
    return original(name);
  };
  await rejected('FORBIDDEN','ops.insights',options,'staff');
});
