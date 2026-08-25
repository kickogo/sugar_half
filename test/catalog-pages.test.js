'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function loadPage(relativePath, wxMock) {
  let definition;
  global.Page = value => { definition = value; };
  global.wx = wxMock;
  const filename = path.join(root, relativePath);
  delete require.cache[require.resolve(filename)];
  require(filename);
  delete global.Page;
  const page = {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) { Object.assign(this.data, patch); }
  };
  return page;
}

function goodsResult(goodsId) {
  return {
    result: {
      success: true,
      data: {
        items: [{ goodsId, name: goodsId, desc: '', priceCents: 100, priceText: '1.00', imageUrl: '', specConfig: null }],
        nextCursor: null,
        hasMore: false
      }
    }
  };
}

test('a category change supersedes an in-flight goods request', async () => {
  const first = deferred();
  const second = deferred();
  const calls = [];
  const page = loadPage('miniprogram/pages/goods/goods.js', {
    cloud: {
      callFunction(options) {
        calls.push(options);
        return calls.length === 1 ? first.promise : second.promise;
      }
    }
  });

  page.onLoad();
  page.onCategoryTap({ currentTarget: { dataset: { id: 'birthday' } } });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].data.category, 'birthday');

  first.resolve(goodsResult('stale-goods'));
  await first.promise;
  await Promise.resolve();
  assert.deepEqual(page.data.filteredGoods, []);
  assert.equal(page.data.loading, true);

  second.resolve(goodsResult('current-goods'));
  await second.promise;
  await Promise.resolve();
  assert.deepEqual(page.data.filteredGoods.map(item => item.goodsId), ['current-goods']);
  assert.equal(page.data.loading, false);
  delete global.wx;
});
