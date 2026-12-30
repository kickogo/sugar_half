'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createMock } = require('../preview/mock');
const { createOperations } = require('../preview/mock/operations');
const { CATALOG, OFFERS } = require('../backend/club/benefitService/catalog');
const { goods } = require('../config/goods_data.json');
const { codeImage } = require('../miniprogram/utils/club-qr');

function fixture(operations) {
  const scores = CATALOG.map(row => ({...row, stock:1, status:1}));
  const mock = createMock({goods, scores, offers:OFFERS, now:() => Date.UTC(2026,11,28), createOperations:operations});
  const call = (name,action,fields={},scene) => mock({name:'mp_'+name,data:{action,...fields}},scene).result;
  const club = (action,fields) => call('benefitService',action,fields);
  const shop = (action,fields) => call('orderService',action,fields);
  return {call,club,shop};
}

test('同一时间领取新人券、优惠码券及积分随行包，券码等长且唯一，重试不重发，核销只改变对应券', () => {
  const { club } = fixture(createOperations);
  const promo = { requestId:'promo-001', code:'SWEET5' };
  const claim = { requestId:'welcome-001', offerId:'all' };
  const bag = { requestId:'redeem-bag', scoreItemId:'club_001' };
  const tea = club('club.promo', promo);
  const welcome = club('club.claim', claim);
  const reward = club('redeem', bag);
  assert.deepEqual(tea.data.offerIds, ['tea5']);
  assert.deepEqual(welcome.data.offerIds, ['welcome15', 'welcome30']);
  const items = () => club('listBenefits').data.items;
  const original = items();
  assert.equal(original.length, 4);
  assert.deepEqual(original.slice(1).map(row => row._id), ['welcome30', 'welcome15', 'tea5']);
  assert.equal(original[0].benefitCode, reward.data.benefitCode);
  const codes = original.map(row => row.benefitCode);
  assert.equal(new Set(codes).size, 4);
  for (const code of codes) assert.match(code, /^TS[0-9A-F]{24}$/);
  assert.deepEqual(club('club.promo', promo).data, tea.data);
  assert.deepEqual(club('club.claim', claim).data, welcome.data);
  assert.equal(club('club.claim', {...claim, offerId:'welfare59'}).code, 'REQUEST_CONFLICT');
  assert.deepEqual(club('redeem', bag).data, reward.data);
  assert.deepEqual(items(), original);
  const benefitCode = codes[2];
  assert.equal(club('redeemBenefit', {benefitCode}).data.status, 'USED');
  assert.equal(club('redeemBenefit', {benefitCode}).code, 'BENEFIT_UNAVAILABLE');
  assert.deepEqual(items().map(row => row.status), ['ACTIVE', 'ACTIVE', 'USED', 'ACTIVE']);
});

test('离线预览领取新人礼与优惠码去重，礼品卡只入账一次，数据场景隔离', () => {
  const {call,club} = fixture();
  assert.equal(club('club.promo',{code:'SWEET5'}).data.claimed,1);
  assert.equal(club('club.claim',{offerId:'all'}).data.claimed,2);
  assert.equal(club('club.promo',{code:'SWEET5'}).code,'ALREADY_CLAIMED');
  const demo = {cardNo:'620260000001',pin:'886622'};
  assert.equal(club('club.bindGift',demo).data.balanceCents,10000);
  assert.equal(club('club.bindGift',demo).code,'GIFT_UNAVAILABLE');
  assert.equal(call('benefitService','club.summary',{},'empty').data.enabled,false);
  assert.equal(club('club.summary').data.gifts.length,1);
  assert.equal(club('club.summary').data.balanceCents,10000);
  assert.equal(club('club.verify',{token:'000000000000'}).success,false);
});

test('七项兑换、取消释放、价格重算、重复确认和退款冻结在离线订单中同步', () => {
  const {call,club,shop} = fixture();
  assert.equal(club('listStore').data.items.length,7);
  const redeem = {requestId:'redeem-001', scoreItemId:'club_003'};
  const reward = club('redeem',redeem).data;
  assert.equal(reward.remainingScores,1080);
  assert.deepEqual(club('redeem',redeem).data,reward);
  const [ticket] = club('listBenefits').data.items;
  const cartItemIds = call('getCartList').data.map(row=>row._id);
  const fields = {cartItemIds,fulfillmentType:'STORE_PICKUP',scheduleSlot:shop('getConfig').data.slots[0],
    requestId:'checkout-001',club:{benefitId:ticket._id,useBalance:false}};
  const mixed = shop('club.quote',fields).data;
  assert.equal(mixed.earnedScores,0);
  assert.equal(mixed.couponCents,1500);
  assert.equal(shop('create',fields).code,'CLUB_PRICE_CHANGED');
  fields.club.expectedTotalCents = mixed.totalPriceCents;
  const {order} = shop('create',fields).data;
  assert.equal(club('listBenefits').data.items[0].status,'LOCKED');
  assert.ok(shop('operate',{orderId:order._id,orderAction:'cancel'}).success);
  assert.equal(club('listBenefits').data.items[0].status,'ACTIVE');

  const other = fixture();
  fields.club = {benefitId:'',useBalance:false};
  const price = other.shop('club.quote',fields).data;
  fields.club.expectedTotalCents = price.totalPriceCents;
  const orderId = other.shop('create',fields).data.order._id;
  for (let i=0;i<2;i++) assert.ok(other.shop('payment.create',{orderId}).success);
  assert.equal(other.club('club.summary').data.level,2);
  assert.equal(other.club('club.summary').data.scores,1680+price.earnedScores);
  assert.ok(other.shop('refund.request',{orderId}).success);
  assert.equal(other.club('club.summary').data.scores,1680);
  assert.deepEqual(other.club('club.ledger').data.items.map(x=>x.type),['freeze','award']);
});

test('会员码只接受十二位数字，二维码在本地生成', () => {
  assert.equal(codeImage('invalid'),'');
  assert.equal(codeImage('12345678901'),'');
  const first = codeImage('001234567890');
  assert.match(first,/^data:image\/gif;base64,/);
  assert.notEqual(first,codeImage('001234567891'));
});
