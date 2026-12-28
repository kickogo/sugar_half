'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const row = { _id: 'addr 1', version: 3, name: '小甜', phone: '13800000001',
  province: '江苏省', city: '苏州市', district: '吴中区', street: '木渎镇', detail: '示例花园', isDefault: false };
const tap = { currentTarget: { dataset: { id: row._id } } };

function mount(name, service, runtime = {}) {
  const filename = path.resolve(__dirname, '../miniprogram/pages', name, name + '.js');
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page(value) { page = value; },
    require(module) { assert.equal(module, '../../services/address'); return service; },
    wx: { showToast() {}, setNavigationBarTitle() {}, ...runtime }
  }, { filename });
  page.setData = function (patch) {
    for (const [key, value] of Object.entries(patch)) {
      if (key.startsWith('form.')) this.data.form[key.slice(5)] = value;
      else this.data[key] = value;
    }
  };
  return page;
}

test('从结算页选中地址只回传一次，编辑地址独立打开且对标识编码', async () => {
  const selected = [], routes = [];
  const page = mount('addresses', { list: async () => [row] }, {
    navigateBack() { routes.push('back'); },
    navigateTo({ url }) { routes.push(url); }
  });
  page.getOpenerEventChannel = () => ({ emit(name, value) { selected.push([name, value]); } });
  page.onLoad({ mode: 'select' });
  await page.onShow();
  page.onAddressTap(tap);
  page.onAddressTap(tap);
  assert.deepEqual(selected, [['selectAddress', row]]);
  page.onHide();
  await page.onShow();
  page.onEdit(tap);
  assert.deepEqual(routes, ['back', '/pages/address-edit/address-edit?id=addr%201']);
});

test('确认删除前不写入，页面隐藏后丢弃原来的确认，重复确认仅删除一次', async () => {
  const dialogs = [], writes = [];
  const page = mount('addresses', {
    list: async () => writes.length ? [] : [row],
    remove: async (...args) => writes.push(args)
  }, { showModal(options) { dialogs.push(options); } });
  page.onLoad({});
  await page.onShow();
  page.onRemove(tap);
  page.onRemove(tap);
  assert.equal(dialogs.length, 1);
  dialogs[0].success({ confirm: false });
  page.onRemove(tap);
  page.onHide();
  await page.onShow();
  dialogs[1].success({ confirm: true });
  assert.equal(writes.length, 0);
  page.onRemove(tap);
  const pending = dialogs[2].success({ confirm: true });
  dialogs[2].success({ confirm: true });
  await pending;
  assert.deepEqual(writes, [[row._id, row.version]]);
  assert.equal(page.data.state, 'empty');
});

test('设置默认地址期间禁止重复操作，隐藏后写入完成再返回会重新加载', async () => {
  let finish, writes = 0;
  const page = mount('addresses', {
    list: async () => [{ ...row, isDefault: writes > 0 }],
    setDefault: () => new Promise(resolve => { writes++; finish = resolve; })
  });
  page.onLoad({});
  await page.onShow();
  const task = page.onSetDefault(tap);
  page.onSetDefault(tap);
  page.onHide();
  finish();
  await task;
  await page.onShow();
  assert.equal(writes, 1);
  assert.equal(page.data.operatingId, '');
  assert.equal(page.data.addresses[0].isDefault, true);
});

test('保存成功但返回失败，后续保存使用新地址标识和版本，不重复新增', async () => {
  const writes = [];
  const page = mount('address-edit', {
    create: async () => { writes.push('create'); return row; },
    update: async (id, version) => { writes.push([id, version]); return row; }
  }, { navigateBack({ fail }) { fail(); } });
  page.onLoad({});
  for (const { key } of page.data.fields) {
    page.onInput({ currentTarget: { dataset: { field: key } }, detail: { value: row[key] } });
  }
  const task = page.onSubmit();
  page.onSubmit();
  await task;
  await page.onSubmit();
  assert.deepEqual(writes, ['create', [row._id, row.version]]);
});

test('连续点击仅发起一次微信地址导入，退出后到达的结果不修改表单', () => {
  const imports = [];
  const page = mount('address-edit', {}, { chooseAddress(options) { imports.push(options); } });
  page.onLoad({});
  page.onImportAddress();
  page.onImportAddress();
  assert.equal(imports.length, 1);
  page.onUnload();
  imports[0].success({ userName: '迟到的地址' });
  assert.equal(page.data.form.name, '');
});
