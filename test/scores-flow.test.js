'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createMember } = require('../preview/mock/member');
const { scores_store: scores } = require('../config/scores_store_data.json');

const event = dataset => ({ currentTarget: { dataset } });
const ok = data => ({ result: { success: true, data } });

function mount(t, intercept = () => undefined) {
  const source = require.resolve('../miniprogram/pages/scores/scores');
  const member = createMember({ scores, now: () => Date.parse('2026-02-01T18:00:00Z') });
  const originalWx = global.wx;
  const originalPage = global.Page;
  t.after(() => {
    global.wx = originalWx;
    global.Page = originalPage;
    delete require.cache[source];
  });
  const calls = [];
  const dialogs = [];
  const toasts = [];
  let page;
  global.Page = definition => { page = { ...definition, setData(patch) { Object.assign(this.data, patch); } }; };
  global.wx = {
    showModal(options) { dialogs.push(options); },
    showToast({ title }) { toasts.push(title); },
    showLoading() {},
    hideLoading() {},
    cloud: {
      async callFunction({ name, data }) {
        const action = data.action || 'balance';
        calls.push({ action, data });
        const response = intercept(action, data);
        return response === undefined ? { result: member(name.slice(3), data) } : response;
      }
    }
  };
  delete require.cache[source];
  require(source);
  const tap = (index = 0) => page.redeem(event({ item: page.data.store[index] }));
  const writes = () => calls.filter(call => call.action === 'redeem');
  return { page, calls, dialogs, toasts, tap, writes };
}

test('积分兑换与我的券分别翻页，缺少有效游标时停止追加', async t => {
  const { page, calls } = mount(t, (action, data) => {
    if (action === 'balance') return;
    const item = action === 'listStore' ? { _id: data.cursor || 'first' } : { benefitCode: data.cursor || 'code' };
    return ok({ items: [item], nextCursor: data.cursor ? null : action, hasMore: true });
  });
  await page.onShow();
  assert.equal(page.data.activeTab, 'store');
  page.onTabTap(event({ tab: 'benefits' }));
  await page.onReachBottom();
  assert.equal(page.data.benefits.length, 2);
  assert.equal(page.data.store.length, 1);
  assert.equal(page.data.benefitsHasMore, false);
  page.onTabTap(event({ tab: 'store' }));
  await page.onReachBottom();
  await page.onReachBottom();
  assert.equal(page.data.store.length, 2);
  assert.deepEqual(calls.slice(-2).map(call => call.data.cursor), ['listBenefits', 'listStore']);
});

test('积分不足、已兑完或余额无效时不会打开确认，也不提交兑换', async t => {
  const { page, tap, writes, dialogs, toasts } = mount(t, action => {
    if (action === 'listStore') return ok([{ ...scores[0], stock: 0 }, scores[5]]);
  });
  await page.onShow();
  tap(0);
  tap(1);
  page.data.userScores = null;
  tap(1);
  assert.equal(dialogs.length, 0);
  assert.equal(writes().length, 0);
  assert.deepEqual(toasts, ['该券已兑完', '积分不足', '积分余额暂不可用，请重试']);
});

test('连续点击和重复确认仅扣一次积分，成功后刷新券码与余额', async t => {
  const { page, tap, dialogs, writes } = mount(t);
  await page.onShow();
  tap();
  tap();
  assert.equal(dialogs.length, 1);
  const pending = dialogs[0].success({ confirm: true });
  dialogs[0].success({ confirm: true });
  tap();
  await pending;
  assert.equal(writes().length, 1);
  assert.equal(page.data.userScores, 1380);
  assert.equal(page.data.store[0].stock, 99);
  dialogs[1].success({ confirm: true });
  assert.equal(page.data.activeTab, 'benefits');
  const [item] = page.data.benefits;
  assert.equal(item.expiresText, '2026-03-04');
  page.onShowBenefit(event({ code: item.benefitCode }));
  assert.match(dialogs[2].content, /DEMO-0001/);
});

test('旧余额不会覆盖返回后的页面，过期确认与取消均不提交', async t => {
  let release;
  const { page, tap, dialogs, writes } = mount(t, action => {
    if (action === 'balance' && !release) return new Promise(resolve => { release = resolve; });
  });
  const first = page.onShow();
  page.onHide();
  await page.onShow();
  release(ok({ scores: 2 }));
  await first;
  assert.equal(page.data.userScores, 1680);
  tap();
  dialogs[0].success({ confirm: false });
  tap();
  page.onHide();
  await page.onShow();
  dialogs[1].success({ confirm: true });
  assert.equal(writes().length, 0);
});

test('切出后兑换超时不重放写入，返回时不展示旧弹窗', async t => {
  let rejectWrite;
  const { page, tap, dialogs, writes, toasts } = mount(t, action => {
    if (action === 'redeem') return new Promise((_, reject) => { rejectWrite = reject; });
  });
  await page.onShow();
  tap();
  const pending = dialogs[0].success({ confirm: true });
  page.onHide();
  await page.onShow();
  tap();
  rejectWrite(new Error('timeout'));
  await pending;
  assert.equal(dialogs.length, 1);
  assert.equal(writes().length, 1);
  assert.equal(page.data.redeeming, false);
  assert.equal(toasts.length, 0);
});
