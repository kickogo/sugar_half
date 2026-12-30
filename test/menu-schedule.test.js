'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadMenuSchedule } = require('../miniprogram/pages/goods/menu-schedule');
const { generateSlots } = require('../cloudfunctions/orderService/core');
const { createMock } = require('../preview/mock');

const now = Date.parse('2026-12-31T09:17:00+08:00');
const businessHours = { open:'09:30', close:'20:30' };
const rules = { hours:'09:30-20:30', minAdvanceHours:24, pickupEnabled:true };
const config = { store:{name:'甜讯'}, rules, slots:generateSlots(now, 2, { businessHours, minAdvanceHours:24 }) };
const ok = data => ({ result:{ success:true, data } });

function setup(t, callFunction) {
  const previous = global.wx;
  global.wx = { cloud:{ callFunction:async event => callFunction(event) } };
  t.mock.method(Date, 'now', () => now);
  t.after(() => { global.wx = previous; });
}

test('按结算页真实时段挑选最早的一项，跨年时按门店日期显示明天', async t => {
  const calls = [];
  setup(t, event => {
    calls.push(event);
    return ok({ ...config, slots:[...config.slots].reverse() });
  });
  assert.deepEqual(await loadMenuSchedule(), {
    storeName:'甜讯', storeBusinessHours:'09:30–20:30', minAdvanceHours:24, pickupHint:'最快明天 09:30 自提'
  });
  assert.deepEqual(calls, [{name:'mp_orderService',data:{action:'getConfig'}}]);
});

test('已过期、缺少预约依据、关闭自提、无时段及不满足最短提前量时隐藏自提时间', async t => {
  let value;
  setup(t, () => ok(value));
  const today = generateSlots(now, 1, { businessHours, minAdvanceHours:0 });
  const expired = generateSlots(now - 86400000, 1, { businessHours, minAdvanceHours:0 });
  for (const changes of [
    {rules:{...rules,pickupEnabled:false}}, {rules:{...rules,pickupEnabled:undefined}}, {slots:[]},
    {slots:undefined}, {slots:today}, {slots:expired, rules:{...rules,minAdvanceHours:0}},
    {slots:[null,{}, {startAt:NaN}, {...config.slots[0],id:'bad'},
      {...config.slots[0],endAt:now}, {...config.slots[0],timezone:'UTC'}]}
  ]) {
    value = {...config, ...changes};
    assert.equal((await loadMenuSchedule()).pickupHint, '');
  }
  value = {...config, rules:{...rules, minAdvanceHours:0}, slots:today};
  assert.equal((await loadMenuSchedule()).pickupHint, '最快今天 09:30 自提');
  value = {...config, slots:config.slots.slice(11)};
  assert.equal((await loadMenuSchedule()).pickupHint, '最快01/02 09:30 自提');
});

test('时段服务失败时只用公开资料，无法读取时不显示虚构营业时间或预约时段', async t => {
  let offline = false;
  setup(t, ({name}) => {
    if (offline || name === 'mp_orderService') throw new Error('timeout');
    return ok({config:{name:'门店',version:1,businessHours,minAdvanceHours:12}});
  });
  assert.deepEqual(await loadMenuSchedule(), {
    storeName:'门店',storeBusinessHours:'09:30–20:30',minAdvanceHours:12,pickupHint:''
  });
  offline = true;
  assert.deepEqual(await loadMenuSchedule(), {
    storeName:'查看门店',storeBusinessHours:'',minAdvanceHours:0,pickupHint:''
  });
});

test('本地商店使用同一份模拟结算排班', async t => {
  const mock = createMock({goods:structuredClone(require('../preview/demo-goods')),now:()=>now});
  setup(t, event => mock(event));
  const menu = await loadMenuSchedule();
  assert.equal(menu.minAdvanceHours,24);
  assert.equal(menu.pickupHint, '最快明天 10:00 自提');
});
