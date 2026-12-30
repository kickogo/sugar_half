'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const file = require.resolve('../miniprogram/pages/product-management/product-management');
const local = createRequire(file);
const source = fs.readFileSync(file, 'utf8');
const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } });
const product = goodsId => ({ goodsId, status: 1, name: '推荐 ' + goodsId, priceCents: 3000 });
const snapshot = (rules = [], version = 0) => ({
  version, names: { a: '芭乐布蕾', b: '蓝莓多多', c: '芒果奶油' },
  config: { enabled: true, limit: 3, rules }
});
const rule = (goodsId, category = '') => ({ goodsId, category });
const ok = data => ({ success: true, data });
const failure = code => ({ success: false, code });

async function mount(overrides = {}) {
  const calls = [], dialogs = [], toasts = [], exits = [];
  const handlers = {
    list: () => ok({ items: [product('a'), product('b')] }),
    getPairings: () => ok(snapshot()),
    savePairings: data => ok({ ...snapshot([], data.expectedVersion + 1), config: data.config }),
    ...overrides
  };
  const wx = global.wx = {
    showModal(opts) { dialogs.push(opts); },
    showToast(opts) { toasts.push(opts.title); },
    navigateBack(opts) { exits.push(opts.delta); },
    cloud: {
      async callFunction({ name, data }) {
        assert.equal(name, 'mp_catalogAdminService');
        calls.push(data);
        return { result: await handlers[data.action](data) };
      }
    }
  };
  let page;
  vm.runInNewContext(source, {
    module: {}, wx, Page(value) { page = value; },
    require(id) {
      if (id === '../../services/staff') return {
        getCapabilities: async () => ({ role: 'admin', canUseStaffWorkbench: true }), isAccessError: () => false
      };
      return local(id);
    }
  }, { filename: file });
  page.setData = patch => Object.assign(page.data, patch);
  await page.onLoad();
  page.onShow();
  return { page, handlers, calls, dialogs, toasts, exits };
}

test.afterEach(() => { delete global.wx; });

test('推荐面板单独读取、调整组内排序和条件，按版本仅提交规则和显示设置', async () => {
  const rules = [rule('a'), rule('b'), rule('c', 'kids')];
  const { page, calls } = await mount({ getPairings: () => ok(snapshot(rules, 5)) });
  assert.equal(calls.length, 1);
  await page.onOpenPairings();
  assert.deepEqual(calls[1], { action: 'getPairings' });
  assert.equal(page.data.pairRules[0].name, '芭乐布蕾');
  assert.equal(page.data.pairRules[1].down, false);
  page.onChangePair(event({ index: 1, action: 'down' }));
  assert.equal(page.data.pairRules[1].goodsId, 'b');
  page.onChangePair(event({ index: 1, action: 'up' }));
  page.onChangePair(event({ index: 2, action: 'category' }, '1'));
  page.onChangePair(event({ index: 1, action: 'remove' }));
  page.onPairLimit(event({}, 7));
  page.onPairEnabled(event({}, false));
  const saving = page.onSavePairings();
  page.onPairEnabled(event({}, true));
  await page.onSavePairings();
  await saving;
  assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[2])), {
    action: 'savePairings', expectedVersion: 5,
    config: { enabled: false, limit: 8, rules: [rule('b'), rule('c', 'birthday')] }
  });
  assert.equal(page.data.pairVersion, 6);
  assert.equal(page.data.pairDirty, false);
});

test('选品只查已上架商品，分页沿用已提交的搜索词，去重后允许相同商品按不同分类推荐', async () => {
  const { page, calls, toasts } = await mount({
    getPairings: () => ok(snapshot([rule('b')])),
    list: ({ cursor }) => ok(cursor ? { items: [product('b')] } : { items: [product('a')], nextCursor: 'p2', hasMore: true })
  });
  await page.onFilterTap(event({ value: '0' }));
  await page.onOpenPairings();
  await page.onOpenPairPicker();
  await page.onClearFilters();
  assert.equal(calls.at(-1).status, 1);
  page.onKeywordInput(event({}, '蓝莓'));
  await page.onSearch();
  page.onKeywordInput(event({}, '草莓'));
  await page.onReachBottom();
  assert.equal(calls.at(-1).status, 1);
  assert.equal(calls.at(-1).cursor, 'p2');
  assert.equal(calls.at(-1).keyword, '蓝莓');
  page.onAddPair(event({ id: 'b' }));
  assert.match(toasts.at(-1), /相同推荐条件/);
  page.onPairTarget(event({}, 1));
  page.onAddPair(event({ id: 'b' }));
  assert.equal(page.data.pairChoosing, false);
  assert.equal(page.data.pairRules[1].category, 'birthday');
  await page.onSavePairings();
  await page.onClosePairings();
  assert.equal(calls.at(-1).status, 0);
  assert.equal(calls.at(-1).keyword, '');
});

test('推荐设置校验响应，版本冲突禁止重放，重新载入后保存失败保留草稿', async () => {
  const { page, handlers, calls, dialogs } = await mount({
    getPairings: () => ok({ config: {}, version: 0, names: {} }),
    savePairings: () => failure('VERSION_CONFLICT')
  });
  await page.onOpenPairings();
  assert.equal(page.data.pairState, 'error');
  handlers.getPairings = () => ok(snapshot());
  await page.onOpenPairings();
  page.onPairLimit(event({}, 0));
  await page.onSavePairings();
  assert.equal(page.data.pairState, 'conflict');
  await page.onSavePairings();
  assert.equal(calls.filter(row => row.action === 'savePairings').length, 1);
  handlers.getPairings = () => ok(snapshot([], 9));
  await page.onOpenPairings();
  assert.equal(page.data.pairVersion, 9);
  handlers.savePairings = () => failure('SERVICE_ERROR');
  page.onPairLimit(event({}, 1));
  await page.onSavePairings();
  assert.equal(page.data.pairLimit, 2);
  assert.equal(page.data.pairDirty, true);
  page.onClosePairings();
  dialogs[0].success({ confirm: false });
  assert.equal(page.data.pairState, 'ready');
  page.onClosePairings();
  dialogs[1].success({ confirm: true });
  assert.equal(page.data.pairState, '');
});

test('关闭、隐藏、撤销权限时丢弃过期响应并清空推荐设置', async () => {
  const fetch = Promise.withResolvers(), save = Promise.withResolvers();
  const { page, handlers, exits, toasts } = await mount({ getPairings: () => fetch.promise, savePairings: () => save.promise });
  const loading = page.onOpenPairings();
  page.onClosePairings();
  handlers.getPairings = () => ok(snapshot([rule('a')], 2));
  await page.onOpenPairings();
  fetch.resolve(ok(snapshot([rule('b')])));
  await loading;
  assert.equal(page.data.pairRules[0].goodsId, 'a');
  page.onPairEnabled(event({}, false));
  const saving = page.onSavePairings();
  page.onHide();
  save.resolve(ok(snapshot([rule('a')], 3)));
  await saving;
  assert.equal(toasts.length, 0);
  assert.equal(page.data.pairRules.length, 0);
  await page.onShow();
  handlers.getPairings = () => failure('STAFF_FORBIDDEN');
  await page.onOpenPairings();
  assert.deepEqual(exits, [1]);
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.pairState, '');
});
