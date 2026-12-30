'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });
const ok = data => ({ result: { success: true, data } });

function mount(t, name, view, respond = () => ok({ items: [] })) {
  const file = require.resolve('../miniprogram/pages/' + name + '/' + name);
  const { Page, wx } = global;
  t.after(() => {
    global.Page = Page;
    global.wx = wx;
    delete require.cache[file];
  });
  const calls = [], nav = [], dialogs = [], titles = [];
  let page;
  global.Page = def => { page = { ...def, setData(patch) { Object.assign(this.data, patch); } }; };
  global.wx = {
    setNavigationBarTitle({ title }) { titles.push(title); },
    navigateTo({ url, success }) {
      nav.push(['page', url]);
      success?.({ eventChannel: { on(key, handler) { page.listener = { key, handler }; } } });
    },
    navigateBack({ delta }) { nav.push(['back', delta]); },
    switchTab({ url }) { nav.push(['tab', url]); },
    showModal(config) { dialogs.push(config); },
    showToast() {},
    cloud: {
      async callFunction({ name, data }) {
        const action = data.action || 'balance';
        calls.push(action);
        if (name === 'mp_storeConfigService') return ok({ config: { version: 1, name: '分店甲' } });
        return respond(action, data);
      }
    }
  };
  delete require.cache[file];
  require(file);
  page.onLoad({ view });
  return { page, calls, nav, dialogs, titles };
}

test('积分明细只展示真实兑换支出，可按北京时间月份、券状态筛选', async t => {
  const { page, calls } = mount(t, 'scores', 'ledger', action => action === 'club.summary'
    ? ok({ enabled: false }) : action === 'balance'
    ? ok({ scores: 43 })
    : ok({ items: [
      { _id: 'a', benefitCode: 'a1', _openid: 'private', status: 'USED', createdAt: Date.UTC(2026, 0, 31, 17),
        itemSnapshot: { title: '代金券', requiredScores: 11 } },
      { _id: 'b', benefitCode: 'b1', status: 'ACTIVE', createdAt: Date.UTC(2026, 0, 9),
        itemSnapshot: { title: '打折券', requiredScores: 33 } },
      { _id: 'c', benefitCode: 'c1', status: 'EXPIRED', itemSnapshot: { title: '未标积分' } }
    ] }));
  await page.onShow();
  assert.deepEqual(calls, ['club.summary', 'balance', 'listBenefits']);
  assert.equal(page.data.userScores, 43);
  assert.deepEqual(page.data.displayRows.map(row => row.requiredScores), [11, 33]);
  assert.equal(page.data.displayRows[0].timeText, '2026-02-01 01:00');
  assert.ok(!Object.hasOwn(page.data.displayRows[0], 'benefitCode'));
  assert.ok(!Object.hasOwn(page.data.benefits[0], '_openid'));
  page.data.months = ['全部时间', '2026-02'];
  page.onPicker(event({ key: 'period' }, '1'));
  assert.equal(page.data.displayRows.length, 1);
  page.onPicker(event({ key: 'filter' }, '1'));
  assert.equal(page.data.displayRows.length, 0);
  page.onPicker(event({ key: 'filter' }, '2'));
  assert.equal(page.data.displayRows[0].statusText, '已使用');
  page.onPicker(event({ key: 'filter' }, 99));
  assert.equal(page.data.filter, 2);
});

test('兑换记录独立分页，不展示未知权益的券码，不在隐藏后接收旧数据', async t => {
  let finish;
  const { page, dialogs, calls } = mount(t, 'scores', 'records', (_, { cursor }) => cursor
    ? new Promise(resolve => { finish = resolve; })
    : ok({ items: [{ benefitCode: 'code', status: 'OTHER' }], nextCursor: 'next', hasMore: true }));
  await page.onShow();
  assert.equal(page.data.displayRows[0].statusText, '状态未知');
  page.onShowBenefit(event({ code: 'code' }));
  assert.equal(dialogs.length, 0);
  const next = page.onReachBottom();
  page.onHide();
  finish(ok({ items: [{ benefitCode: 'stale', status: 'ACTIVE' }] }));
  await next;
  assert.equal(page.data.displayRows.length, 1);
  assert.deepEqual(calls, ['listBenefits', 'listBenefits']);
});

test('积分商城按实际库存、所需积分和余额过滤，可查看不同种类及使用条件', async t => {
  const { page, dialogs, calls, titles } = mount(t, 'scores', 'benefits', action => {
    if (action === 'balance') return ok({ scores: 99 });
    if (action === 'listStore') return ok({ items: [
      { _id: 'one', stock: 1, title: '新品券', requiredScores: 99, desc: '仅周末使用' },
      { _id: 'two', stock: 0, title: '售罄', requiredScores: 2 },
      { _id: 'three', stock: 2, title: '权益卡', kind: 'card', requiredScores: 100 },
      { _id: 'four', stock: 2, title: '茶具', kind: 'goods', requiredScores: 333 },
      { _id: 'five', title: '库存未知', requiredScores: 1 }
    ] });
    return ok({ items: [] });
  });
  await page.onShow();
  assert.deepEqual(calls, ['listBenefits']);
  await page.onReturnStore();
  assert.equal(titles.at(-1), '积分商城');
  assert.equal(page.data.storeName, '分店甲');
  for (const [category, ids] of [['available', ['one']], ['card', ['three']], ['goods', ['four']]]) {
    page.onCategory(event({ category }));
    assert.deepEqual(page.data.visibleItems.map(item => item._id), ids);
  }
  page.onCategory(event({ category: 'all' }));
  page.redeem(event({ item: page.data.store[4] }));
  assert.equal(dialogs.length, 0);
  page.redeem(event({ item: page.data.store[0] }));
  assert.match(dialogs[0].content, /仅周末使用/);
  page.data.store[0] = { ...page.data.store[0], desc: '使用条件变更' };
  dialogs[0].success({ confirm: true });
  assert.ok(!calls.includes('redeem'));
});

test('积分规则只读并可访问券码和门店', async t => {
  const rules = mount(t, 'scores', 'rules', () => ok({ enabled: false }));
  await rules.page.onShow();
  assert.deepEqual(rules.calls, ['club.summary']);
  rules.page.openView(event({ view: 'benefits' }));
  rules.page.openRedemption();
  rules.page.openStore();
  rules.page.goOrder();
  assert.deepEqual(rules.nav, [
    ['page', '/pages/scores/scores?view=benefits'],
    ['page', '/pages/gifts/gifts?view=promo&from=scores'],
    ['page', '/pages/stores/stores'],
    ['tab', '/pages/goods/goods']
  ]);
});

test('礼品卡服务未开放时禁止录入，保留权益与门店入口', async t => {
  const { page, calls, nav } = mount(t, 'gifts', 'cards', () => ok({ enabled: false }));
  for (const view of ['cards', 'promo', 'redeem', 'welcome']) {
    page.onLoad({ view });
    await page.onShow();
    assert.equal(page.data.view, view);
    assert.match(page.data.info.heading, /暂未开放/);
    page.onInput(event({ field: 'pin' }, 'ABCDEF'));
    page.onInput(event({ field: 'promo' }, 'ABCDEF'));
    page.onClaim(event({ id: 'all' }));
    assert.equal(page.data.member, null);
    assert.equal(page.data.pin, '');
    assert.equal(page.data.promo, '');
  }
  page.onOpen(event({ view: 'store' }));
  page.onOpen(event({ view: 'benefits' }));
  page.onShop();
  assert.deepEqual(nav, [
    ['page', '/pages/scores/scores?view=store'], ['page', '/pages/scores/scores?view=benefits'],
    ['tab', '/pages/goods/goods']
  ]);
  assert.deepEqual(calls, Array(4).fill('club.summary'));
  const source = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/gifts/gifts.wxml'), 'utf8');
  assert.doesNotMatch(source, /open-type="contact"/);
  assert.match(source, /shop-contact\.wxml/);
  assert.match(source, /class="card-pin"[^>]*password="\{\{true\}\}"/);
  assert.doesNotMatch(source, /<textarea|模拟|演示/);
});

for (const [child, entry, target] of [['gifts', 'promo', 'store'], ['gifts', 'promo', 'benefits'], ['scores', 'rules', 'benefits']]) {
  test(entry + ' 返回 ' + target + ' 时只返回上一页并刷新对应的数据', async t => {
    const parent = mount(t, 'scores', entry === 'rules' ? 'store' : 'benefits');
    if (entry === 'rules') parent.page.openView(event({ view: 'rules' }));
    else parent.page.openRedemption();
    const options = Object.fromEntries(new URL(parent.nav[0][1], 'https://example.org').searchParams);
    const sub = mount(t, child, entry);
    sub.page.onLoad(options);
    sub.page.getOpenerEventChannel = () => ({
      emit(key, value) {
        assert.equal(key, parent.page.listener.key);
        parent.page.listener.handler(value);
      }
    });
    if (entry === 'rules') sub.page.openView(event({ view: target }));
    else sub.page.onOpen(event({ view: target }));
    assert.deepEqual(sub.nav, [['back', 1]]);
    await parent.page.onShow();
    assert.equal(parent.page.data.activeTab, target);
    assert.ok(sub.calls.includes(target === 'store' ? 'listStore' : 'listBenefits'));
  });
}
