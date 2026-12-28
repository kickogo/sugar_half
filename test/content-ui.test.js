'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const view = require('../miniprogram/utils/public-content-view');

function mount(name, service, wx = {}) {
  const filename = path.resolve(__dirname, '../miniprogram/pages', name, name + '.js');
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page(definition) { page = definition; },
    require(id) {
      if (id === '../../services/public-content') return service;
      assert.equal(id, '../../utils/public-content-view');
      return view;
    },
    wx
  }, { filename });
  page.setData = patch => {
    for (const [key, value] of Object.entries(patch)) {
      const image = /^licenses\[(\d+)\]\.imageFailed$/.exec(key);
      if (image) page.data.licenses[image[1]].imageFailed = value;
      else page.data[key] = value;
    }
  };
  return page;
}

const notice = {
  title: '预约须知', version: '第 3 版', publishedAt: Date.UTC(2026, 11, 31, 16),
  sections: [{ title: '', paragraphs: ['按预约时间到店。', '<b>保留原文</b>'] }]
};
const licenses = ['a', 'b'].map(id => ({
  licenseId: id, licenseName: '证照' + id, subjectName: '测试门店',
  publishedAt: notice.publishedAt, imageFileId: 'cloud://env/licenses/' + id
}));
const imageEvent = (index, url = licenses[index].imageFileId) => ({ currentTarget: { dataset: { index, url } } });

test('须知只读展示已发布的正文，发布日期按北京时间跨年，无效日期留空', async () => {
  let calls = 0;
  const page = mount('order-notice', { notice: async () => { calls++; return { notice }; } });
  const load = page.onLoad();
  page.onShow();
  assert.equal(page.data.state, 'loading');
  await load;
  assert.equal(calls, 1);
  assert.equal(page.data.state, 'ready');
  assert.equal(page.data.notice.publishedAtText, '2027年1月1日');
  assert.deepEqual(page.data.notice.sections, notice.sections);
  assert.equal(view.formatPublishedAt(notice.publishedAt - 1), '2026年12月31日');
  for (const bad of [null, 0, NaN, '无日期', Number.MAX_VALUE]) assert.equal(view.formatPublishedAt(bad), '');
});

test('公示读取失败后可以重试，连续点击只发一次请求，未发布不填入示例', async () => {
  for (const [name, key, empty] of [['order-notice', 'notice', null], ['business-licenses', 'licenses', []]]) {
    let calls = 0;
    const page = mount(name, { async [key]() {
      if (++calls === 1) throw new Error('internal error');
      return { [key]: empty };
    } });
    await page.onLoad();
    assert.equal(page.data.state, 'error');
    assert.ok(page.data.error && !page.data.error.includes('internal error'));
    const retry = page.onRetry();
    page.onRetry();
    assert.equal(page.data.state, 'loading');
    await retry;
    assert.equal(calls, 2);
    assert.equal(page.data.state, 'empty');
    assert.equal(page.data.error, '');
    assert.deepEqual(page.data[key], empty);
  }
});

test('公示页隐藏后补发未完成的读取，旧请求和卸载后的回复不能覆盖页面', async () => {
  const reads = [];
  const page = mount('order-notice', {
    notice: () => new Promise((resolve, reject) => reads.push({ resolve, reject }))
  });
  const old = page.onLoad();
  page.onHide();
  const current = page.onShow();
  reads[1].resolve({ notice });
  await current;
  reads[0].reject(new Error('延迟返回'));
  await old;
  assert.equal(page.data.state, 'ready');
  const pending = page.load();
  page.onUnload();
  reads[2].resolve({ notice });
  await pending;
  assert.equal(page.data.state, 'loading');
  assert.equal(page.data.notice, null);
});

test('单张证照图片失败可以单独重试，过期图片事件不改变当前证照', async () => {
  let calls = 0;
  const page = mount('business-licenses', {
    licenses: async () => { calls++; return { licenses }; }
  });
  await page.onLoad();
  assert.equal(page.data.licenses[0].publishedAtText, '2027年1月1日');
  page.onImageError(imageEvent(0, 'cloud://old'));
  page.onImageError(imageEvent(1));
  assert.equal(page.data.licenses[0].imageFailed, false);
  assert.equal(page.data.licenses[1].imageFailed, true);
  page.onRetryImage(imageEvent(1));
  assert.equal(page.data.licenses[1].imageFailed, false);
  page.onHide();
  page.onImageError(imageEvent(0));
  page.onShow();
  assert.equal(calls, 1);
  assert.equal(page.data.licenses[0].imageFailed, false);
});

test('原图预览只允许当前证照，离开后忽略预览失败回调', async () => {
  const previews = [], messages = [];
  const page = mount('business-licenses', { licenses: async () => ({ licenses }) }, {
    previewImage(options) { previews.push(options); },
    showToast(options) { messages.push(options.title); }
  });
  await page.onLoad();
  page.onPreview(imageEvent(0, 'cloud://other'));
  page.onPreview(imageEvent(1));
  assert.equal(previews.length, 1);
  assert.equal(previews[0].current, licenses[1].imageFileId);
  assert.deepEqual(previews[0].urls, licenses.map(item => item.imageFileId));
  previews[0].fail();
  assert.match(messages[0], /原图/);
  page.onPreview(imageEvent(0));
  page.onHide();
  page.onShow();
  previews[1].fail();
  page.onUnload();
  page.onPreview(imageEvent(1));
  assert.equal(previews.length, 2);
  assert.equal(messages.length, 1);
});
