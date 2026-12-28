'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { ENV_ID } = require('../miniprogram/services/cloud');

const access = { role: 'admin', canUseStaffWorkbench: true };
const config = {
  version: 3, name: '木渎门店', address: '测试路', phone: '', businessHours: { open: '09:00', close: '21:00' },
  coordinates: null, deliveryEnabled: false, pickupEnabled: true,
  minAdvanceHours: 24, deliveryRadiusMeters: 30000, deliveryRateCentsPerStartedKm: 300
};
const draft = { _id: 'n1', title: '下单须知', version: '1', sections: [{ title: '', paragraphs: ['第一段'] }] };
const license = { _id: 'l1', subjectName: '门店', licenseName: '执照', imageFileId: 'cloud://' + ENV_ID + '.sugar-half-mp/content/test.jpg', status: 'DRAFT' };
const content = { noticeDraft: draft, publishedNotice: null, licenses: [license] };
const tick = () => new Promise(resolve => setImmediate(resolve));
const event = (field, value, index = 0) => ({ currentTarget: { dataset: { field, index } }, detail: { value } });
const select = { currentTarget: { dataset: { id: license._id } } };

function load(name, overrides = {}, getCapabilities = async () => access) {
  const modals = [], toasts = [], routes = [];
  const read = s => readFileSync(path.resolve(__dirname, '../miniprogram', s + '.js'), 'utf8');
  let page;
  const context = vm.createContext({
    module: { exports: {} },
    wx: {
      showModal: options => modals.push(options), showToast: options => toasts.push(options.title),
      navigateBack: options => options.fail(), switchTab: options => routes.push(options.url)
    },
    Page(value) { page = value; },
    require(id) {
      if (id === '../../services/storage') return require('../miniprogram/services/storage');
      if (id === '../../utils/ops-settings-page') return context.module.exports;
      if (id === '../../services/staff') return { getCapabilities };
      if (id === '../../services/store-config') return { getAdmin: async () => config, ...overrides };
      if (id === '../../services/public-content') return { admin: async () => content, ...overrides };
      throw new Error(id);
    }
  });
  vm.runInContext('(() => {' + read('utils/ops-settings-page') + '})()', context);
  vm.runInContext(read('pages/' + name + '/' + name), context);
  page.setData = patch => {
    for (const [key, value] of Object.entries(patch)) {
      const keys = key.replace(/\[(\d+)\]/g, '.$1').split('.');
      const last = keys.pop();
      keys.reduce((target, k) => target[k], page.data)[last] = value;
    }
  };
  return { page, modals, toasts, routes };
}

for (const pageName of ['store-settings', 'public-content-admin']) {
  test(pageName + ' 隐藏后清空数据，返回重新校验，旧权限不能恢复访问', async () => {
    let calls = 0;
    const first = Promise.withResolvers();
    const { page, routes } = load(pageName, {}, () => ++calls === 1 ? first.promise
      : Promise.resolve(calls === 2 ? access : { ...access, role: 'staff' }));
    const request = page.onLoad();
    page.onShow();
    assert.equal(calls, 1);
    page.onHide();
    await page.onShow();
    assert.equal(page.data.authorized, true);
    page.onHide();
    assert.equal(page.data.authorized, false);
    assert.ok(!page.data.config && !page.data.noticeId);
    await page.onShow();
    first.resolve(access);
    await request;
    assert.equal(page.data.authorized, false);
    assert.deepEqual(routes, ['/pages/my/my']);
  });
}

test('门店金额、配送范围和预约时间拒绝空值及无法精确表示的输入，保留零值', async () => {
  const { page, modals } = load('store-settings');
  await page.onLoad();
  for (const [field, invalid] of [
    ['minAdvanceHours', ['', ' ', '1.5', '-1', '721', '1e1']],
    ['deliveryRateYuan', ['', '0.001', '1000.01', 'abc']],
    ['deliveryRadiusKm', ['', '0.999', '1.0034', '100.001']]
  ]) {
    const saved = page.data.form[field];
    for (const value of invalid) {
      page.onInput(event(field, value));
      page.save();
      assert.equal(modals.length, 0, field + value);
    }
    page.onInput(event(field, saved));
  }
  page.onInput(event('minAdvanceHours', '0'));
  page.onInput(event('deliveryRateYuan', '0'));
  page.onInput(event('deliveryRadiusKm', '1.001'));
  assert.equal(page.value().deliveryRateCentsPerStartedKm, 0);
  assert.equal(page.value().minAdvanceHours, 0);
  assert.equal(page.value().deliveryRadiusMeters, 1001);
  page.onInput(event('deliveryRateYuan', '2.01'));
  assert.equal(page.value().deliveryRateCentsPerStartedKm, 201);
  page.onInput(event('deliveryEnabled', true));
  assert.throws(() => page.value(), /坐标/);
  page.onInput(event('longitude', '123'));
  page.onInput(event('latitude', '92'));
  assert.throws(() => page.value(), /纬度/);
});

test('门店确认锁定表单，旧确认失效，版本冲突后重读最新配置', async () => {
  let version = 1;
  const writes = [];
  const { page, modals } = load('store-settings', {
    getAdmin: async () => ({ ...config, version: version++ }),
    update: async (value, expected) => {
      writes.push([value.name, expected]);
      throw Object.assign(new Error('冲突'), { code: 'STORE_CONFIG_CONFLICT' });
    }
  });
  await page.onLoad();
  page.onInput(event('name', '旧配置'));
  const stale = page.save();
  page.save();
  assert.equal(modals.length, 1);
  page.onHide();
  await page.onShow();
  const fresh = page.save();
  page.onInput(event('name', '改动'));
  modals[0].success({ confirm: true });
  await stale;
  assert.deepEqual(writes, []);
  assert.equal(page.data.submitting, true);
  modals[1].success({ confirm: true });
  await fresh;
  assert.deepEqual(writes, [[config.name, 2]]);
  assert.equal(page.data.config.version, 3);
  assert.equal(page.data.submitting, false);
});

test('两类公示表单分别保存，编辑后须知禁止发布旧稿，发布前确认并复核服务器草稿', async () => {
  let current = draft;
  const published = [];
  const { page, modals } = load('public-content-admin', {
    admin: async () => ({ ...content, noticeDraft: current }),
    saveLicense: async data => ({ licenseId: data.licenseId }),
    saveNotice: async data => { current = { ...data, _id: draft._id }; return { noticeId: draft._id }; },
    publishNotice: async noticeId => { published.push(noticeId); return { noticeId }; }
  });
  await page.onLoad();
  page.sectionField(event('body', '新内容'));
  page.publishNotice();
  assert.equal(modals.length, 0);
  page.editLicense(select);
  page.field(event('subjectName', '新主体'));
  page.publishLicense(select);
  assert.equal(modals.length, 0);
  await page.saveLicense();
  assert.equal(page.data.noticeDirty, true);
  assert.equal(page.data.noticeSections[0].body, '新内容');
  page.field(event('licenseName', '新证照'));
  await page.saveNotice();
  assert.equal(page.data.noticeDirty, false);
  assert.equal(page.data.licenseName, '新证照');
  const stale = page.publishNotice();
  page.publishNotice();
  assert.equal(modals.length, 1);
  current = { ...current, version: '2' };
  modals[0].success({ confirm: true });
  await stale;
  assert.equal(published.length, 0);
  current = { ...current, version: '1' };
  const success = page.publishNotice();
  modals[1].success({ confirm: true });
  await success;
  assert.deepEqual(published, ['n1']);
  assert.equal(page.data.publishedNotice.version, '1');
  assert.equal(page.data.licenseName, '新证照');
});

test('证照发布复核期间退出不写入，返回后允许取消或按选中证照驳回', async () => {
  let reads = 0;
  const pending = Promise.withResolvers();
  const writes = [];
  const { page, modals } = load('public-content-admin', {
    admin: async () => ++reads === 2 ? pending.promise : content,
    publishLicense: async id => writes.push(id),
    rejectLicense: async (licenseId, reason) => { writes.push([licenseId, reason]); return { licenseId }; }
  });
  await page.onLoad();
  const stale = page.publishLicense(select);
  modals[0].success({ confirm: true });
  await tick();
  page.onHide();
  await page.onShow();
  pending.resolve(content);
  await stale;
  const cancel = page.publishLicense(select);
  modals[1].success({ confirm: false });
  await cancel;
  assert.deepEqual(writes, []);
  const reject = page.rejectLicense(select);
  modals[2].success({ confirm: true, content: ' 图片不清楚 ' });
  await reject;
  assert.deepEqual(writes, [['l1', '图片不清楚']]);
  assert.equal(page.data.licenses[0].statusLabel, '已驳回');
});

test('公示加载失败可重试，保存中被撤权后清空数据并退出', async () => {
  let reads = 0;
  const { page, routes } = load('public-content-admin', {
    admin: async () => { if (!reads++) throw new Error('加载失败'); return content; },
    saveNotice: async () => { throw Object.assign(new Error(), { code: 'FORBIDDEN' }); }
  });
  await page.onLoad();
  assert.equal(page.data.state, 'error');
  await page.load();
  assert.equal(page.data.authorized, true);
  await page.saveNotice();
  assert.equal(page.data.noticeId, '');
  assert.equal(page.data.licenses.length, 0);
  assert.deepEqual(routes, ['/pages/my/my']);
});

test('不允许保存或发布错误目录的旧证照，仍可驳回或修正', async () => {
  let writes = 0;
  const invalid = { ...license, imageFileId: license.imageFileId.replace('/content/', '/avatars/') };
  const { page, modals, toasts } = load('public-content-admin', {
    admin: async () => ({ ...content, licenses: [invalid] }),
    saveLicense: async () => { writes++; return { licenseId: license._id }; }
  });
  await page.onLoad();
  await page.publishLicense(select);
  assert.equal(modals.length, 0);
  assert.match(toasts.at(-1), /路径无效/);
  const reject = page.rejectLicense(select);
  assert.equal(modals.length, 1);
  modals[0].success({ confirm: false });
  await reject;
  page.editLicense(select);
  await page.saveLicense();
  assert.equal(writes, 0);
  assert.match(toasts.at(-1), /content/);
  page.field(event('imageFileId', license.imageFileId));
  await page.saveLicense();
  assert.equal(writes, 1);
});
