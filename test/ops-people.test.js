'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const code = 'ABCDEFGHJKLMNPQRSTUV';
const superAdmin = { canUseStaffWorkbench: true, role: 'super_admin' };
const tap = id => ({ currentTarget: { dataset: { id } } });
const input = value => ({ detail: { value } });
const tick = () => new Promise(resolve => setImmediate(resolve));

function pageFixture(route = 'admin-management') {
  const dialogs = [], writes = [], exits = [], clipboard = [], toasts = [];
  const staff = {
    getCapabilities: async () => superAdmin,
    isAccessError: error => error.code === 'STAFF_FORBIDDEN'
  };
  const service = {
    listAdmins: async () => ({ admins: [
      { id: 'self', role: 'super_admin', isCurrent: true, version: 2, displayName: '店长' },
      { id: 'other', role: 'admin', isCurrent: false, version: 0, displayName: '店员' }
    ] }),
    listInvites: async () => ({ invites: [
      { id: 'open', displayName: '新同事', version: 1, codeHint: code, status: 'active', codeHash: 'private' },
      { id: 'closed', displayName: '已离职', version: 2, codeHint: 'WXYZ', status: 'revoked' }
    ] }),
    createInvite: async name => { writes.push(['create', name]); return { code }; },
    revokeInvite: async (...args) => { writes.push(['invite', ...args]); return { inviteId: args[0] }; },
    revokeAdmin: async (...args) => { writes.push(['admin', ...args]); return { adminId: args[0] }; },
    redeemInvite: async value => { writes.push(['redeem', value]); return { role: 'admin' }; }
  };
  const wx = {
    showModal: options => dialogs.push(options),
    showToast: options => toasts.push(options.title),
    navigateBack: options => { exits.push(options.delta); options.fail(); },
    switchTab: options => exits.push(options.url),
    redirectTo: options => exits.push(options.url),
    setClipboardData: options => clipboard.push(options.data)
  };
  let page;
  const filename = path.join(__dirname, '..', 'miniprogram', 'pages', route, route + '.js');
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page(definition) { page = { ...definition, setData(update) { Object.assign(this.data, update); } }; },
    require(id) {
      if (id === '../../services/admin-role') return service;
      if (id === '../../services/staff' && route === 'admin-management') return staff;
      throw new Error('Unexpected module ' + id);
    },
    wx
  }, { filename });
  return { page, staff, service, dialogs, writes, exits, clipboard, toasts };
}

test('管理员页面拒绝普通管理员、未知角色和缺失角色，能力校验过期时不查询名单', async () => {
  for (const capability of [{ ...superAdmin, role: 'admin' }, { ...superAdmin, role: 'staff' }, { canUseStaffWorkbench: true }, { ...superAdmin, canUseStaffWorkbench: false }]) {
    const { page, staff, service, exits } = pageFixture();
    staff.getCapabilities = async () => capability;
    let lists = 0;
    service.listAdmins = async () => { lists += 1; return { admins: [] }; };
    await page.onLoad();
    assert.equal(lists, 0);
    assert.equal(page.data.authorized, false);
    assert.deepEqual(exits, [1, '/pages/my/my']);
  }
  const { page, service } = pageFixture();
  let lists = 0;
  service.listInvites = async () => { lists += 1; return { invites: [] }; };
  const pending = page.onLoad();
  page.onHide();
  await pending;
  assert.equal(lists, 0);
});

test('权限请求失败可重试，返回时失权即清理并退出', async () => {
  const { page, staff, exits } = pageFixture();
  staff.getCapabilities = async () => { throw new Error('offline'); };
  await page.onLoad();
  page.onShow();
  assert.equal(page.data.capabilityState, 'error');
  assert.equal(exits.length, 0);
  staff.getCapabilities = async () => superAdmin;
  await page.load();
  assert.equal(page.data.admins.length, 2);
  page.onHide();
  assert.equal(page.data.admins.length, 0);
  staff.getCapabilities = async () => ({ role: null, canUseStaffWorkbench: false });
  await page.onShow();
  assert.equal(page.data.authorized, false);
  assert.deepEqual(exits, [1, '/pages/my/my']);
});

test('邀请码仅在创建后展示，只有主动分享能携带，关闭后清理', async () => {
  const { page, writes, dialogs, clipboard } = pageFixture();
  await page.onLoad();
  assert.equal(page.data.invites[0].codeHint, code.slice(-4));
  assert.equal(page.data.invites[0].codeHash, undefined);
  assert.equal(page.data.invites[1].statusText, '已撤销');
  page.onNameInput(input('  新同事  '));
  const creating = page.createInvite();
  page.createInvite();
  page.revokeInvite(tap('open'));
  page.revokeAdmin(tap('other'));
  await creating;
  assert.equal(dialogs.length, 0);
  assert.deepEqual(writes, [['create', '新同事']]);
  assert.equal(page.data.createdCode, code);
  const share = page.onShareAppMessage({ from: 'button' });
  assert.equal(share.path, '/pages/admin-invite/admin-invite?code=' + code);
  assert.ok(share.imageUrl);
  assert.equal(page.onShareAppMessage({ from: 'menu' }).path.includes(code), false);
  page.copyCode();
  await page.closeCode();
  page.copyCode();
  assert.deepEqual(clipboard, [code]);
  assert.equal(page.data.createdCode, '');
  assert.equal(page.onShareAppMessage({ from: 'button' }).path.includes(code), false);
});

test('隐藏后旧邀请响应与旧撤销弹窗不能影响新页面', async () => {
  const { page, dialogs, writes } = pageFixture();
  await page.onLoad();
  const pending = page.revokeInvite(tap('open'));
  page.onHide();
  await page.onShow();
  const revoke = page.revokeAdmin(tap('other'));
  dialogs[0].success({ confirm: true });
  await pending;
  assert.equal(page.data.mutating, true);
  dialogs[1].success({ confirm: true, content: '人员调整' });
  await tick();
  page.onHide();
  await page.onShow();
  dialogs[2].success({ confirm: true });
  await revoke;
  assert.deepEqual(writes, []);
  page.onNameInput(input('新同事'));
  const create = page.createInvite();
  page.onUnload();
  await create;
  assert.equal(page.data.createdCode, '');
  assert.equal(page.data.authorized, false);
});

test('撤销管理员要求二次确认和非空原因，保留旧账号的版本零', async () => {
  const { page, dialogs, writes } = pageFixture();
  await page.onLoad();
  page.revokeAdmin(tap('self'));
  page.revokeInvite(tap('closed'));
  assert.equal(dialogs.length, 0);
  const invalid = page.revokeAdmin(tap('other'));
  dialogs.shift().success({ confirm: true, content: '  ' });
  await invalid;
  assert.equal(page.data.mutating, false);
  assert.equal(dialogs.length, 0);
  page.onNameInput(input('新同事'));
  const pending = page.revokeAdmin(tap('other'));
  page.createInvite();
  page.revokeInvite(tap('open'));
  assert.equal(dialogs.length, 1);
  dialogs.shift().success({ confirm: true, content: ' 结束交接 ' });
  await tick();
  assert.equal(dialogs.length, 1);
  assert.deepEqual(writes, []);
  const final = dialogs.shift();
  final.success({ confirm: true });
  final.success({ confirm: true });
  await pending;
  assert.deepEqual(writes, [['admin', 'other', '结束交接', 0]]);
  assert.equal(page.data.mutating, false);
});

test('取消撤销可继续操作，邀请撤销随版本提交，写入失权后清空列表', async () => {
  const { page, service, dialogs, writes, exits } = pageFixture();
  await page.onLoad();
  const cancelled = page.revokeInvite(tap('open'));
  dialogs.shift().success({ confirm: false });
  await cancelled;
  assert.equal(page.data.mutating, false);
  const confirmed = page.revokeInvite(tap('open'));
  dialogs.shift().success({ confirm: true });
  await confirmed;
  assert.deepEqual(writes, [['invite', 'open', 1]]);
  service.createInvite = async () => { throw Object.assign(new Error('无权限'), { code: 'FORBIDDEN' }); };
  page.onNameInput(input('新同事'));
  await page.createInvite();
  assert.equal(page.data.authorized, false);
  assert.equal(page.data.invites.length, 0);
  assert.deepEqual(exits, [1, '/pages/my/my']);
});

test('撤销返回其他邀请编号时不报告成功，旧响应不能显示消息', async () => {
  const { page, service, dialogs, toasts } = pageFixture();
  await page.onLoad();
  service.revokeInvite = async () => ({ inviteId: 'other' });
  const uncertain = page.revokeInvite(tap('open'));
  dialogs.shift().success({ confirm: true });
  await uncertain;
  assert.match(toasts[0], /未确认/);
  assert.equal(page.data.mutating, false);
  let finish;
  service.revokeInvite = () => new Promise(resolve => { finish = resolve; });
  const pending = page.revokeInvite(tap('open'));
  dialogs.shift().success({ confirm: true });
  await tick();
  page.onHide();
  await page.onShow();
  finish({ inviteId: 'open' });
  await pending;
  assert.equal(toasts.length, 1);
});

test('受邀人手动确认后只兑换一次，成功后清理邀请码再进工作台', async () => {
  const { page, writes, exits } = pageFixture('admin-invite');
  page.onLoad({ code: code.toLowerCase() });
  page.openWorkbench();
  assert.deepEqual(exits, []);
  assert.deepEqual(writes, []);
  const pending = page.redeem();
  page.redeem();
  await pending;
  page.redeem();
  assert.deepEqual(writes, [['redeem', code]]);
  assert.equal(page.data.success, true);
  assert.equal(page.data.code, '');
  page.openWorkbench();
  assert.deepEqual(exits, ['/pages/staff-workbench/staff-workbench']);
});

test('受邀页不展示原始异常，异常响应不授权，离开清理输入和旧响应', async () => {
  const { page, service, writes } = pageFixture('admin-invite');
  page.onLoad({ code: '%' });
  await page.redeem();
  assert.deepEqual(writes, []);
  page.onInput(input(code));
  service.redeemInvite = async () => { throw new Error(code); };
  await page.redeem();
  assert.ok(page.data.error && !page.data.error.includes(code));
  service.redeemInvite = async () => ({ role: 'customer' });
  await page.redeem();
  assert.equal(page.data.success, false);
  service.redeemInvite = async () => ({ role: 'admin' });
  const pending = page.redeem();
  page.onHide();
  page.onShow();
  await pending;
  assert.equal(page.data.code, '');
  assert.equal(page.data.success, false);
});
