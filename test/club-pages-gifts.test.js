'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const file = require.resolve('../miniprogram/pages/gifts/gifts');
const local = createRequire(file);
const tap = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });
const summary = (fields = {}) => ({
  enabled: true, memberStatus: 'ACTIVE', level: 1, growth: 2, scores: 34, balanceCents: 500,
  offers: ['welcome15', 'welcome30', 'tea5', 'welfare59'].map(id => ({ id, title: id, desc: '', claimed: false })),
  gifts: [], ...fields
});

async function open(view, responses) {
  const dialogs = [], toasts = [], scans = [];
  let page;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    wx: {
      showToast: ({ title }) => toasts.push(title),
      showModal: options => dialogs.push(options),
      scanCode: options => scans.push(options),
      setNavigationBarTitle() {}
    },
    require: key => key === '../../services/club' ? { summary: async () => summary(), ...responses } : local(key),
    Page: object => { page = object; }
  });
  page.setData = data => Object.assign(page.data, data);
  page.onLoad({ view });
  await page.onShow();
  const fill = (field, value) => page.onInput(tap({ field }, value));
  return { page, dialogs, toasts, scans, fill };
}

test('一键领券只更新本次发放的三种券，福利券另领，拦截重复点击', async () => {
  const requests = [];
  const { page } = await open('welcome', {
    claim: async id => {
      requests.push(id);
      const offerIds = id === 'all' ? ['welcome15', 'welcome30', 'tea5'] : [id];
      return { claimed: offerIds.length, offerIds };
    }
  });
  const all = tap({ id: 'all' });
  const welfare = tap({ id: 'welfare59' });
  const claiming = page.onClaim(all);
  await page.onClaim(welfare);
  await claiming;
  assert.equal(page.data.canClaimAll, false);
  assert.equal(page.data.offers.filter(row => row.claimed).length, 3);
  await page.onClaim(all);
  await page.onClaim(welfare);
  await page.onClaim(welfare);
  assert.deepEqual(requests, ['all', 'welfare59']);
  assert.ok(page.data.offers.every(row => row.claimed));
});

test('优惠码校验、转大写、领取后清空，失败提示不回显异常或口令', async () => {
  const requests = [];
  const { page, toasts, fill } = await open('promo', {
    promo: async code => {
      requests.push(code);
      if (requests.length === 1) throw Object.assign(new Error('sensitive'), { code: 'TOO_MANY_ATTEMPTS' });
      return { claimed: 1, offerIds: ['tea5'] };
    }
  });
  fill('promo', 'bad!');
  await page.onPromo();
  assert.equal(requests.length, 0);
  fill('promo', ' a_bc-22 ');
  await page.onPromo();
  assert.match(toasts.at(-1), /10 分钟/);
  await page.onPromo();
  assert.deepEqual(requests, ['A_BC-22', 'A_BC-22']);
  assert.doesNotMatch(toasts.join(), /sensitive|A_BC/i);
  assert.equal(page.data.promo, '');
  assert.ok(page.data.offers.find(row => row.id === 'tea5').claimed);
});

test('礼品卡须同意、确认才提交，保留密码大小写，兑换后重读余额及北京时间记录', async () => {
  const bindings = [];
  const record = { title: '甜讯礼品卡', amountCents: 1234, createdAt: Date.UTC(2026, 1, 28, 17), private: 'discard' };
  const { page, dialogs, scans, fill } = await open('redeem', {
    summary: async () => summary(bindings.length ? { balanceCents: 1734, gifts: [record] } : {}),
    bindGift: async (...args) => { bindings.push(args); return { amountCents: 1234, balanceCents: 1734 }; }
  });
  page.onScan();
  scans[0].success({ result: 'https://example.org' });
  assert.equal(page.data.cardNo, '');
  page.onScan();
  scans[1].success({ result: 'ab-12345' });
  assert.equal(page.data.cardNo, 'AB-12345');
  fill('pin', 'AbC123');
  page.onBindCard();
  assert.equal(dialogs.length, 0);
  page.onAgree();
  page.onBindCard();
  page.onBindCard();
  assert.equal(dialogs.length, 1);
  dialogs[0].success({ confirm: false });
  assert.equal(bindings.length, 0);
  page.onBindCard();
  const bound = dialogs[1].success({ confirm: true });
  assert.equal(page.data.pin, '');
  await bound;
  assert.deepEqual(bindings, [['AB-12345', 'AbC123']]);
  assert.equal(page.data.view, 'cards');
  assert.equal(page.data.member.balance, '17.34');
  assert.equal(page.data.gifts[0].amount, '12.34');
  assert.equal(page.data.gifts[0].date, '2026-03-01 01:00');
  assert.doesNotMatch(JSON.stringify([page.data, dialogs]), /AbC123|AB-12345|discard/);
});

test('未授权或离开页面后禁止写入，切换礼品卡页清空凭证', async () => {
  let calls = 0;
  for (const view of ['redeem', 'promo', 'welcome']) {
    const write = async () => calls++;
    const { page, fill, dialogs } = await open(view, {
      summary: async () => summary({ memberStatus: 'EXPIRED' }), claim: write, promo: write, bindGift: write
    });
    fill('promo', 'abcde');
    fill('cardNo', 'ABC123');
    fill('pin', 'AbC123');
    page.onAgree();
    page.onBindCard();
    await page.onClaim(tap({ id: 'all' }));
    await page.onPromo();
    assert.equal(dialogs.length, 0);
    assert.equal(page.data.pin, '');
    assert.equal(page.data.promo, '');
  }
  const { page, fill, dialogs } = await open('redeem', { bindGift: async () => calls++ });
  fill('pin', 'AbC123');
  page.onOpen(tap({ view: 'cards' }));
  assert.equal(page.data.pin, '');
  page.onOpen(tap({ view: 'redeem' }));
  fill('cardNo', 'ABC123');
  fill('pin', 'AbC123');
  page.onAgree();
  page.onBindCard();
  page.onHide();
  assert.equal(page.data.pin, '');
  await page.onShow();
  await dialogs[0].success({ confirm: true });
  assert.equal(calls, 0);
});
