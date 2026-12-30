'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { compile } = require('../preview/compile-wxml');

const path = require.resolve('../miniprogram/pages/marketing-management/marketing-management');
const local = createRequire(path);
const tap = (dataset, value) => ({ currentTarget:{dataset}, detail:{value} });
const member = {
  id:'sample', version:'v1', nickName:'小甜', memberStatus:'ACTIVE',
  level:2, growth:35, scores:230, balanceCents:1500, _openid:'not-for-page'
};
const stock = { id:'club_001', version:'stock-v1', title:'随行包', stock:5, status:1, configured:true, redeemCount:1, requiredScores:1380 };
const offer = { id:'welcome15', version:0, faceCents:1500, minSpendCents:0, title:'新人券', days:30, enabled:true };
const gift = { id:'issued-1', version:'card-v1', last4:'0001', amountCents:5000, createdAt:10, expiresAt:Date.now()+100000, status:'ACTIVE' };
const issued = { ...gift, cardNo:'TS0000000000000001', pin:'DEMO0001' };
const ok = data => ({ result:{success:true, data} });
const fail = code => ({ result:{success:false, code, errMsg:'操作失败'} });
const role = value => ({staffEnabled:true, canUseStaffWorkbench:true, role:value});
const list = (...items) => ({items,hasMore:false,nextCursor:null});

function mount(overrides = {}) {
  const calls = [], dialogs = [], messages = [], exits = [];
  const mock = {
    'staff.capabilities': role('super_admin'), 'ops.members':list(member),
    'ops.member': { ...member, logs:[{title:'购物赠分', scoresChange:40, createdAt:5}] },
    'ops.stock':list(stock), 'ops.offers':list(offer), 'ops.gifts':list(issued),
    'ops.issueGift':issued, ...overrides
  };
  const wx = {
    cloud:{callFunction:async ({name,data}) => {
      calls.push({name,...structuredClone(data)});
      const response = mock[data.action];
      return typeof response === 'function' ? response(data) : ok(response || {});
    }},
    showToast:({title}) => messages.push(title),
    showModal:options => dialogs.push(options),
    navigateBack:options => options.fail(),
    switchTab:({url}) => exits.push(url)
  };
  let page;
  const module = request => {
    if (request !== '../../services/marketing' && request !== '../../services/staff') return local(request);
    const file = local.resolve(request), exports = {};
    vm.runInNewContext(fs.readFileSync(file,'utf8'), { wx, require:createRequire(file), module:exports });
    return exports.exports;
  };
  vm.runInNewContext(fs.readFileSync(path,'utf8'), {wx,require:module, Page:definition=>{page=definition;}});
  page.setData = data => Object.assign(page.data,data);
  const open = next => page.onOpen(tap({next}));
  const item = id => page.onOpen(tap({id}));
  const field = (field,value) => page.onInput(tap({field},value));
  const tab = tab => page.onTab(tap({tab}));
  const save = () => {
    page.onSave();
    return dialogs.shift().success({confirm:true});
  };
  return { page, calls, dialogs, messages, exits, mock, open, item, field, tab, save, wx };
}

test('扫码仅填入原券码，显示尾号后二次确认才核销，重复点击只发一次', async () => {
  const {page, wx, calls, dialogs, open} = mount();
  const scans = [];
  wx.scanCode = opts => scans.push(opts);
  await page.onLoad();
  await page.onScanBenefit();
  assert.equal(scans.length,0);
  open('redeem');
  const code = 'TS0123456789ABCDEF01234567';
  const pending = page.onScanBenefit();
  await page.onScanBenefit();
  page.onSave();
  assert.equal(scans.length,1);
  assert.equal(scans[0].onlyFromCamera,true);
  assert.deepEqual([...scans[0].scanType],['qrCode']);
  scans[0].success({result:code});
  await pending;
  assert.equal(page.data.form.benefitCode,code);
  assert.equal(dialogs.length,0);
  page.onSave();
  const dialog = dialogs.shift();
  assert.match(dialog.content,/4567/);
  assert.ok(!dialog.content.includes(code));
  dialog.success({confirm:false});
  assert.equal(calls.some(c=>c.action==='redeemBenefit'),false);
  page.onSave();
  const confirm = dialogs.shift();
  const saving = confirm.success({confirm:true});
  confirm.success({confirm:true});
  await saving;
  assert.deepEqual(calls.filter(c=>c.action==='redeemBenefit'),
    [{name:'mp_benefitService',action:'redeemBenefit',benefitCode:code}]);
  assert.equal(page.data.form.benefitCode,'');
});

test('仅手输新版六组券码时还原分组空格，历史券号和扫码内容保持原值', async () => {
  const {page, wx, open, field, save, calls} = mount();
  await page.onLoad();
  const grouped = 'TS 0123 4567 89AB CDEF 0123 4567';
  const raw = 'TS0123456789ABCDEF01234567';
  for (const input of [grouped, grouped.replaceAll(' ', '　'), raw, 'TS ABCD Ef12', 'Old Code-001']) {
    open('redeem');
    field('benefitCode',input);
    await save();
  }
  open('redeem');
  wx.scanCode = opts => opts.success({result:grouped});
  await page.onScanBenefit();
  await save();
  open('redeem');
  await page.onScanBenefit();
  field('benefitCode',grouped);
  await save();
  assert.deepEqual(calls.filter(c=>c.action==='redeemBenefit').map(c=>c.benefitCode),
    [raw,raw,raw,'TS ABCD Ef12','Old Code-001',grouped,raw]);
});

test('会员身份码、链接和异常二维码不能当作券码，支持区分大小写的旧券码', async () => {
  const {page, wx, calls, dialogs, open, field} = mount();
  await page.onLoad();
  open('redeem');
  for (const result of ['123456789012','1234 5678 9012','https://example.org/',undefined,'A'.repeat(65),'old\ncode']) {
    field('benefitCode','previous');
    wx.scanCode = opts => opts.success({result});
    await page.onScanBenefit();
    assert.equal(page.data.form.benefitCode,'');
    assert.ok(page.data.warning);
  }
  field('benefitCode','123456789012');
  page.onSave();
  assert.match(page.data.warning,/会员码/);
  assert.equal(dialogs.length,0);
  wx.scanCode = opts => opts.success({result:'Legacy-Code_A1'});
  await page.onScanBenefit();
  assert.equal(page.data.form.benefitCode,'Legacy-Code_A1');
  assert.equal(page.data.warning,'');
  assert.equal(calls.some(c=>c.action==='redeemBenefit'),false);
});

test('离线、扫码取消和相机权限错误保留手输，离开后丢弃扫码结果', async () => {
  const {page, wx, messages, open, field, mock} = mount();
  await page.onLoad();
  open('redeem');
  field('benefitCode','DEMO-TICKET');
  await page.onScanBenefit();
  assert.match(messages[0],/手动输入/);
  wx.scanCode = opts => opts.fail({errMsg:'scanCode:fail cancel'});
  await page.onScanBenefit();
  assert.equal(page.data.warning,'');
  wx.scanCode = opts => opts.fail({errMsg:'scanCode:fail auth deny'});
  await page.onScanBenefit();
  assert.match(page.data.warning,/相机权限/);
  assert.equal(page.data.form.benefitCode,'DEMO-TICKET');
  let scan;
  wx.scanCode = opts => { scan = opts; };
  const pending = page.onScanBenefit();
  page.onBack();
  open('redeem');
  scan.success({result:'TSold'});
  await pending;
  assert.equal(page.data.form.benefitCode,'');
  const second = page.onScanBenefit();
  page.onHide();
  mock['staff.capabilities'] = { staffEnabled:false, canUseStaffWorkbench:false, role:null };
  await page.onShow();
  scan.success({result:'TSold'});
  await second;
  assert.equal(page.data.authorized,false);
  assert.equal(page.data.form.benefitCode,'');
  assert.equal(page.data.scanning,false);
});

test('营销管理模板可编译，所有处理器已注册', () => {
  const {page} = mount();
  const source = fs.readFileSync(path.replace(/\.js$/, '.wxml'),'utf8');
  assert.ok(vm.runInNewContext(compile(source)).length);
  for (const [,handler] of source.matchAll(/bind\w+="(\w+)"/g)) assert.equal(typeof page[handler],'function',handler);
});

test('直达拒绝普通账号，弱网重试，重新显示页面时检查权限并清空数据', async () => {
  const { page, exits, mock, calls } = mount({'staff.capabilities':() => Promise.reject(new Error())});
  await page.onLoad();
  page.onShow();
  assert.equal(page.data.authorized,false);
  assert.equal(page.data.capabilityState,'error');
  mock['staff.capabilities'] = role('admin');
  await page.load();
  assert.equal(page.data.rows[0].nickName,'小甜');
  assert.doesNotMatch(JSON.stringify(page.data),/not-for-page/);
  page.onHide();
  assert.equal(page.data.rows.length,0);
  mock['staff.capabilities'] = { staffEnabled:false, canUseStaffWorkbench:false, role:null };
  await page.onShow();
  assert.equal(page.data.authorized,false);
  assert.deepEqual(exits,['/pages/my/my']);
  assert.equal(calls.filter(c=>c.action==='ops.members').length,1);
});

test('切换页签、搜索和翻页均忽略较旧结果，分页去重', async () => {
  let resolve;
  const {page, field, tab, mock, calls} = mount();
  await page.onLoad();
  mock['ops.members'] = ({query,cursor}) => {
    if (query === '旧') return new Promise(done=>{resolve=done;});
    return ok(cursor ? list(member,{...member,id:'u2'}) : {...list(member),hasMore:true,nextCursor:'more'});
  };
  field('query','旧');
  const stale = page.onSearch();
  field('query',' 小甜 ');
  await page.onSearch();
  field('query','未提交');
  await page.onMore();
  assert.deepEqual(calls.at(-1), {name:'mp_benefitService',action:'ops.members',query:'小甜',cursor:'more'});
  assert.equal(page.data.rows.length,2);
  await tab('stock');
  resolve(fail('FORBIDDEN'));
  await stale;
  assert.equal(page.data.rows[0].title,stock.title);
  assert.equal(page.data.authorized,true);
});

test('查阅会员详情及真实流水，调分必须填写有效数量与原因，重复确认只提交一次', async () => {
  const {page, calls, dialogs, item, field, open} = mount();
  await page.onLoad();
  await item(member.id);
  assert.equal(page.data.current.logs[0].change,'+40');
  assert.equal(page.data.current.balance,'15.00');
  open('adjust');
  field('delta','100');
  page.onSave();
  assert.equal(dialogs.length,0);
  field('reason','核对积分');
  page.onOption(tap({sign:'minus'}));
  field('delta','231');
  page.onSave();
  assert.equal(dialogs.length,0);
  field('delta','130');
  page.onSave();
  page.onSave();
  assert.equal(dialogs.length,1);
  const dialog = dialogs.pop();
  const pending = dialog.success({confirm:true});
  dialog.success({confirm:true});
  await pending;
  const updates = calls.filter(r=>r.action==='ops.adjust');
  assert.equal(updates.length,1);
  assert.equal(updates[0].delta,-130);
  assert.equal(updates[0].version,'v1');
  assert.ok(updates[0].requestId);
  assert.equal(page.data.screen,'list');
});

test('只有超级管理员能发卡、作废和暂停会员，写操作被撤权后立即清屏', async () => {
  const {page, item, tab, open, mock, field, save, exits} = mount({'staff.capabilities':role('admin')});
  await page.onLoad();
  await item(member.id);
  open('status');
  assert.equal(page.data.screen,'detail');
  page.onBack();
  await tab('gifts');
  open('issue');
  item(gift.id);
  assert.equal(page.data.screen,'list');
  mock['staff.capabilities'] = role('super_admin');
  mock['ops.status'] = () => fail('FORBIDDEN');
  page.onHide();
  await page.onShow();
  await item(member.id);
  open('status');
  field('reason','暂停账户');
  await save();
  assert.deepEqual(exits,['/pages/my/my']);
  assert.equal(page.data.authorized,false);
  assert.equal(page.data.current,null);
  assert.equal(page.data.form.reason,'');
});

test('新建库存并设置成零，拒绝版本冲突，不覆盖顾客已兑换的数量', async () => {
  const {page,calls,item,tab,field,save} = mount({'ops.saveStock':()=>fail('OPS_CONFLICT')});
  await page.onLoad();
  await tab('stock');
  item(stock.id);
  field('stock','0');
  page.onOption(tap({}));
  field('reason','盘点下架');
  await save();
  const update = calls.at(-1);
  assert.equal(update.stock,0);
  assert.equal(update.status,0);
  assert.equal(update.version,'stock-v1');
  assert.equal(page.data.locked,true);
  page.onSave();
  await page.onBack();
  assert.equal(calls.at(-1).action,'ops.stock');
  assert.equal(calls.filter(c=>c.action==='ops.saveStock').length,1);
});

test('优惠券使用整数分，保留零版本和关闭状态，拒绝小数截断及超期', async () => {
  const {page,dialogs,calls,item,tab,field,save} = mount();
  await page.onLoad();
  await tab('offers');
  item(offer.id);
  page.onOption(tap({}));
  field('reason','调整活动');
  field('face','8.999');
  page.onSave();
  assert.equal(dialogs.length,0);
  field('face','8.9');
  field('threshold','99.01');
  field('days','366');
  page.onSave();
  assert.equal(dialogs.length,0);
  field('days','7');
  await save();
  const update = calls.find(c=>c.action==='ops.saveOffer');
  assert.equal(update.version,0);
  assert.equal(update.faceCents,890);
  assert.equal(update.minSpendCents,9901);
  assert.equal(update.enabled,false);
  assert.equal(update.days,7);
});

test('发卡需要二次确认，卡密仅在完成页显示，隐藏或关闭后清除，禁止作废已绑卡', async () => {
  const {page,calls,dialogs,tab,open,item,field,save,mock} = mount();
  await page.onLoad();
  await tab('gifts');
  assert.doesNotMatch(JSON.stringify(page.data),/DEMO0001/);
  open('issue');
  field('amount','105.80');
  field('days','365');
  field('reason','顾客购买');
  page.onSave();
  dialogs.pop().success({confirm:false});
  assert.equal(calls.at(-1).action,'ops.gifts');
  await save();
  assert.equal(calls.at(-1).amountCents,10580);
  assert.equal(page.data.issued.pin,issued.pin);
  page.onBack();
  assert.equal(page.data.screen,'done');
  mock['ops.gifts'] = list({...gift,status:'BOUND'});
  await page.onFinish();
  assert.doesNotMatch(JSON.stringify(page.data),/DEMO0001/);
  item(gift.id);
  assert.equal(page.data.screen,'list');
  page.onHide();
  assert.equal(page.data.issued,null);
});

test('发卡结果未知时重试沿用原请求编号和原金额，回放仅显示尾号', async () => {
  const {page,calls,tab,open,field,save,mock} = mount({'ops.issueGift':()=>fail('OPS_FAILED')});
  await page.onLoad();
  await tab('gifts');
  open('issue');
  field('amount','50');
  field('days','30');
  field('reason','活动赠卡');
  await save();
  assert.equal(page.data.locked,true);
  field('amount','100');
  mock['ops.issueGift'] = {...issued,replayed:true};
  await save();
  const updates = calls.filter(r=>r.action==='ops.issueGift');
  assert.equal(updates.length,2);
  assert.deepEqual(updates[0],updates[1]);
  assert.equal(page.data.issued.last4,'0001');
  assert.equal(page.data.issued.pin,undefined);
  assert.equal(page.data.issued.cardNo,undefined);
});

test('作废仅发出编号及版本，离开后不再应用迟到的发行结果', async () => {
  let resolve;
  const {page,calls,tab,open,item,field,save} = mount({'ops.issueGift':()=>new Promise(done=>{resolve=done;})});
  await page.onLoad();
  await tab('gifts');
  item(gift.id);
  field('reason','撤销');
  await save();
  const update = calls.find(r=>r.action==='ops.voidGift');
  assert.equal(update.id,gift.id);
  assert.equal(update.version,gift.version);
  assert.equal(update.cardNo,undefined);
  open('issue');
  field('amount','100');
  field('days','1');
  field('reason','活动');
  const pending = save();
  page.onUnload();
  resolve(ok(issued));
  await pending;
  assert.equal(page.data.issued,null);
  assert.equal(page.data.authorized,false);
});

test('旧服务明确不支持新接口才回退，核销和调分继续走原服务', async () => {
  const {page,calls,mock,open,field,save} = mount({'ops.members':()=>fail('OPS_FAILED')});
  await page.onLoad();
  assert.equal(page.data.legacy,false);
  assert.ok(page.data.error);
  mock['ops.members'] = () => fail('FORBIDDEN_ACTION');
  await page.load();
  assert.equal(page.data.legacy,true);
  open('adjust');
  field('targetOpenid','demo');
  field('delta','10');
  field('reason','补发积分');
  await save();
  assert.equal(calls.at(-1).action,'adjust');
  open('redeem');
  field('benefitCode','DEMO-TICKET');
  await save();
  assert.equal(calls.at(-1).action,'redeemBenefit');
  assert.equal(page.data.form.benefitCode,'');
});
