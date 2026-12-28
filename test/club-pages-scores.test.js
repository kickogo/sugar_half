'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CATALOG } = require('../backend/club/benefitService/catalog');

const ok = data => ({ result: { success: true, data } });
const tap = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });
const row = (type, scoresChange) => ({
  _id: type, type, scoresChange, createdAt: Date.UTC(2026, 0, 31, 17),
  title: type + '事件', _openid: 'private', benefitCode: 'private'
});

function mount(t, view, respond) {
  const filename = require.resolve('../miniprogram/pages/scores/scores');
  const { Page, wx } = global;
  t.after(() => {
    global.Page = Page;
    global.wx = wx;
    delete require.cache[filename];
  });
  const calls = [], dialogs = [];
  let page;
  global.Page = definition => { page = definition; };
  global.wx = {
    showModal: data => dialogs.push(data),
    cloud: {
      async callFunction({ name, data }) {
        if (name === 'mp_storeConfigService') return ok({ config: { name: '分店' } });
        if (name === 'mp_getUserInfo') return ok({ scores: 99 });
        calls.push(data.action);
        if (data.action === 'club.summary') return ok({ enabled: true, scores: 99 });
        return respond(data);
      }
    }
  };
  delete require.cache[filename];
  require(filename);
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ view });
  return { page, calls, dialogs };
}

test('积分明细按北京时间筛选收入、支出、冻结、解冻，记录可用积分的真实变化', async t => {
  const items = [row('award', 100), row('redeem', -10), row('freeze', -90), row('unfreeze', 90), row('refund', 0)];
  const { page, calls } = mount(t, 'ledger', () => ok({ items, hasMore: false }));
  await page.onShow();
  assert.deepEqual(calls, ['club.summary', 'club.ledger']);
  assert.equal(page.data.userScores, 99);
  assert.deepEqual(page.data.displayRows.map(item => item.changeText), ['+100', '-10', '-90', '+90', '0']);
  assert.doesNotMatch(JSON.stringify(page.data), /private/);
  page.data.months = ['全部时间', '2026-01', '2026-02'];
  page.onPicker(tap({ key: 'period' }, 1));
  assert.equal(page.data.displayRows.length, 0);
  page.onPicker(tap({ key: 'period' }, 2));
  assert.equal(page.data.displayRows.length, 5);
  for (const [index, label] of ['收入', '支出', '冻结', '解冻'].entries()) {
    page.onPicker(tap({ key: 'filter' }, index + 1));
    assert.equal(page.data.displayRows.length, 1);
    assert.equal(page.data.displayRows[0].statusText, label);
    assert.equal(page.data.displayRows[0].id, items[index]._id);
  }
});

test('积分明细翻页去重，忽略重复游标、网络失败和离开后的旧响应', async t => {
  let finish, count = 0;
  const { page, calls } = mount(t, 'ledger', ({ cursor }) => {
    if (count++ === 0) return { result: { success: false, code: 'CLUB_FAILED' } };
    if (!cursor) return ok({ items: [row('award', 33)], hasMore: true, nextCursor: 'A' });
    if (count === 3) return ok({ items: [row('award', 33), row('expire', -3)], hasMore: true, nextCursor: 'A' });
    return new Promise(resolve => { finish = resolve; });
  });
  await page.onShow();
  assert.ok(page.data.benefitsError);
  assert.equal(page.data.userScores, 99);
  await page.retryBenefits();
  await page.moreRows();
  assert.equal(page.data.benefitsHasMore, false);
  assert.equal(page.data.displayRows.length, 2);
  await page.onShow();
  const pending = page.moreRows();
  await page.moreRows();
  page.onHide();
  finish(ok({ items: [row('expire', -3)] }));
  await pending;
  assert.equal(page.data.displayRows.length, 1);
  assert.equal(calls.filter(action => action === 'club.ledger').length, 5);
  assert.ok(!calls.includes('listBenefits'));
});

test('新积分规则仅加载会员开关，七项奖励沿用真实门槛、面额和商品图', async t => {
  const rules = mount(t, 'rules');
  await rules.page.onShow();
  assert.equal(rules.page.data.clubEnabled, true);
  assert.deepEqual(rules.calls, ['club.summary']);
  const { page } = mount(t, 'store', ({ action }) => ok({
    items: action === 'listStore' ? CATALOG.map(item => ({ ...item, stock: 1 })) : []
  }));
  await page.onShow();
  const store = page.data.store;
  assert.deepEqual(store.map(item => item.requiredScores), [1380, 100, 600, 1200, 10688, 3588, 750]);
  for (const index of [0, 1, 4, 5]) {
    assert.ok(store[index].imageUrl);
    assert.ok(fs.existsSync(path.join(__dirname, '../miniprogram', store[index].imageUrl)));
  }
  assert.deepEqual(store.slice(2, 4).map(item => [item.faceValue, item.faceUnit, item.desc]),
    [[15, '元', '满100元可用'], [30, '元', '满198元可用']]);
  assert.ok(store.slice(4).every(item => item.random && !item.faceValue));
  assert.equal(store[6].cup, true);
});

test('锁定中的会员券不可出示券码，消费券面额取自快照', async t => {
  const { page, dialogs } = mount(t, 'benefits', () => ok({ items: [
    { _id: 'id', benefitCode: 'ABCD', status: 'LOCKED', itemSnapshot: { title: '福利券', faceValue: 59.9, faceUnit: '元' } }
  ] }));
  await page.onShow();
  const benefit = page.data.benefits[0];
  assert.equal(benefit.faceValue, 59.9);
  assert.equal(benefit.statusText, '已锁定');
  assert.equal(benefit.usable, false);
  page.onShowBenefit(tap({ code: benefit.benefitCode }));
  assert.equal(dialogs.length, 0);
});
