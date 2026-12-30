'use strict';

const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const { createRequire } = require('node:module');
const { compile } = require('../preview/compile-wxml');
const { summarize } = require('../backend/club/benefitService/insights-core');

const file = require.resolve('../miniprogram/pages/business-insights/business-insights');
const local = createRequire(file);
const tap = dataset => ({currentTarget:{dataset}});
const now = Date.UTC(2026,11,29,1,37);
const day = 86400000;
const admin = {staffEnabled:true, canUseStaffWorkbench:true, role:'admin'};
function report(days) {
  const order = {
    _id:'order-1',status:'FINISHED',paymentMode:'production',paidAt:now-day,totalPriceCents:10001,
    club:{balanceUsedCents:5000,couponCents:1500,discountCents:500},
    items:[{goodsId:'cake',name:'甜心蛋糕',unitPriceCents:17001,quantity:1}]
  };
  const rows = summarize({days,now,users:[{createdAt:now}],orders:[
    order,{...order,_id:'order-2',refundStatus:'SUCCEEDED'},
    {...order,_id:'order-3',paidAt:now-days*day}
  ]});
  rows.simulated = true;
  return rows;
}

function mount() {
  let page;
  const calls=[], exits=[];
  const staff = {
    getCapabilities:async()=>admin,
    isAccessError:error=>error.code==='STAFF_DISABLED'
  };
  const api = {read:async days=>report(days)};
  const marketing = {
    ops:(action,options)=>{
      calls.push({action,...options});
      return api.read(options.days);
    }
  };
  const wx={
    showToast:()=>{},
    navigateBack:options=>options.fail(),
    switchTab:({url})=>exits.push(url)
  };
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{
    wx,Page:definition=>{page=definition;},
    require:id=>id==='../../services/marketing'?marketing:id==='../../services/staff'?staff:local(id)
  });
  page.setData=update=>Object.assign(page.data,update);
  return {page,calls,exits,staff,api};
}

test('经营页模板可编译，默认 7 天，首次展示只读一次，分值和退款按汇总显示',async()=>{
  const template=compile(fs.readFileSync(file.replace(/\.js$/,'.wxml'),'utf8'));
  new vm.Script('('+template+')');
  const {page,calls}=mount();
  const first=page.onLoad();
  page.onShow();
  await first;
  assert.deepEqual(calls,[{action:'insights',days:7}]);
  const {report:r,points,selected}=page.data;
  assert.equal(r.simulated,true);
  assert.equal(r.clock,'09:37');
  assert.equal(r.net,'¥150.01');
  assert.equal(r.gross,'¥300.02');
  assert.equal(r.refund,'¥150.01');
  assert.equal(r.wechat,'¥100.01');
  assert.equal(r.balance,'¥50.00');
  assert.equal(r.marketing[1].value,'100.0%');
  assert.equal(r.products[0].amount,'¥170.01');
  assert.equal(r.change,'持平');
  assert.equal(points.length,7);
  assert.equal(selected.index,5);
  assert.equal(selected.height,100);
  page.onDetails(); page.onRank(); page.onRules();
  assert.equal(page.data.showDetails && page.data.expanded && page.data.showRules,true);
});

test('切换指标、前后移动及点选不重复请求，支持小时及 30 天趋势',async()=>{
  const {page,calls}=mount();
  await page.onLoad();
  page.onMetric(tap({key:'orderCount'}));
  assert.equal(page.data.selected.value,'1 单');
  page.onMetric(tap({key:'newMembers'}));
  page.onStep(tap({offset:'1'}));
  assert.equal(page.data.selected.value,'1 人');
  page.onPoint(tap({index:'0'}));
  page.onStep(tap({offset:-1}));
  page.onMetric(tap({key:'unsafe'}));
  await page.onPeriod(tap({days:2}));
  assert.equal(page.data.selected.index,0);
  assert.equal(calls.length,1);
  await page.onPeriod(tap({days:'1'}));
  assert.equal(page.data.points.length,10);
  assert.equal(page.data.selected.tick,'09:00');
  assert.equal(page.data.report.marketing[1].value,'—');
  assert.equal(page.data.report.kpis[1].value,'—');
  await page.onPeriod(tap({days:30}));
  assert.equal(page.data.points.length,30);
  assert.equal(page.data.ticks.length,3);
});

test('快速切换不显示已过期的响应或错误，隐藏后清空数据，返回重新验权',async()=>{
  const {page,api,staff,exits}=mount();
  await page.onLoad();
  page.onShow();
  const pending=[];
  api.read=()=>new Promise((resolve,reject)=>pending.push({resolve,reject}));
  const first=page.onPeriod(tap({days:30}));
  const second=page.onPeriod(tap({days:1}));
  assert.equal(page.data.report,null);
  pending[1].resolve(report(1));
  await second;
  pending[0].reject(new Error('旧请求'));
  await first;
  assert.equal(page.data.days,1);
  assert.equal(page.data.state,'ready');
  const next=page.onRefresh();
  page.onHide();
  pending[2].resolve(report(1));
  await next;
  assert.equal(page.data.report,null);
  assert.equal(page.data.points.length,0);
  staff.getCapabilities=async()=>({...admin,canUseStaffWorkbench:false});
  await page.onShow();
  assert.equal(page.data.authorized,false);
  assert.deepEqual(exits,['/pages/my/my']);
});

test('普通顾客无数据读取，超级管理员可以读，撤权后立即退出',async()=>{
  const {page,calls,staff}=mount();
  staff.getCapabilities=async()=>({...admin,role:'customer'});
  await page.onLoad();
  assert.equal(calls.length,0);
  assert.equal(page.data.state,'denied');
  const another=mount();
  another.staff.getCapabilities=async()=>({...admin,role:'super_admin'});
  await another.page.onLoad();
  assert.equal(another.page.data.state,'ready');
  another.api.read=async()=>{throw Object.assign(new Error(),{code:'FORBIDDEN'});};
  await another.page.onRefresh();
  assert.equal(another.page.data.state,'denied');
  assert.equal(another.page.data.report,null);
  assert.deepEqual(another.exits,['/pages/my/my']);
});

test('失败或不完整数据不得展示旧金额，支持切换周期及重试',async()=>{
  const {page,api}=mount();
  await page.onLoad();
  api.read=async()=>{throw Object.assign(new Error('请缩短统计周期'),{code:'OPS_REPORT_LIMIT'});};
  await page.onRefresh();
  assert.equal(page.data.error,'请缩短统计周期');
  assert.equal(page.data.report,null);
  for(const edit of [
    r=>r.current.netCents=-1,r=>r.series.pop(),r=>r.series[0].orderCount++,
    r=>r.products[0].name=null,r=>r.products[0].quantity=Infinity,r=>r.previous=null
  ]){
    api.read=async days=>{const r=report(days);edit(r);return r;};
    await page.onRefresh();
    assert.equal(page.data.state,'error');
    assert.equal(page.data.report,null);
  }
  api.read=async days=>summarize({days,now,users:[],orders:[]});
  await page.onRefresh();
  assert.equal(page.data.report.empty,true);
  assert.equal(page.data.points.every(p=>p.height===0),true);
  assert.equal(page.data.report.wechatWidth,0);
});
