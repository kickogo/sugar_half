'use strict';

const orders = require('../../services/orders');
const storeConfig = require('../../services/store-config');
const { formatTime } = require('../../utils/order-view');

const HOUR = 3600000;
const HOURS = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;

function header(name, hours, advance) {
  if (typeof name !== 'string' || !name.trim() || typeof hours !== 'string' ||
      !HOURS.test(hours) || hours.slice(0, 5) >= hours.slice(6)) return null;
  return {
    storeName: name.trim(), storeBusinessHours: hours.replace('-', '–'),
    minAdvanceHours: Number.isSafeInteger(advance) && advance > 0 ? advance : 0,
    pickupHint: ''
  };
}

// 只展示结算可选的时段。用北京时间比较日期，跨年、跨时区时也保持与订单一致。
function earliestPickup(slots, rules, now) {
  if (rules.pickupEnabled !== true || !Array.isArray(slots) ||
      !Number.isSafeInteger(rules.minAdvanceHours) || rules.minAdvanceHours < 0) return '';
  const earliest = now + rules.minAdvanceHours * HOUR;
  let first = Infinity;
  for (const slot of slots) {
    if (!slot || !Number.isSafeInteger(slot.startAt) || slot.startAt < earliest ||
        slot.startAt <= now || slot.startAt >= first || slot.startAt % 60000 !== 0) continue;
    const time = formatTime(slot.startAt);
    if (!time || slot.id !== time.replace(' ', 'T') + '+08:00') continue;
    if (slot.endAt !== slot.startAt + HOUR || slot.timezone !== 'Asia/Shanghai') continue;
    const end = formatTime(slot.endAt);
    if (end.slice(0, 10) !== time.slice(0, 10) || time.slice(11) < rules.hours.slice(0, 5) ||
        end.slice(11) > rules.hours.slice(6)) continue;
    first = slot.startAt;
  }
  if (!Number.isFinite(first)) return '';
  const time = formatTime(first);
  const day = time.slice(0, 10);
  const label = day === formatTime(now).slice(0, 10) ? '今天' :
    day === formatTime(now + 24 * HOUR).slice(0, 10) ? '明天' : day.slice(5).replace('-', '/');
  return '最快' + label + ' ' + time.slice(11) + ' 自提';
}

async function loadMenuSchedule() {
  const response = await orders.getConfig().catch(() => null);
  const result = response && response.result;
  const data = result && result.success === true && result.data;
  if (data && data.store && data.rules) {
    const menu = header(data.store.name, data.rules.hours, data.rules.minAdvanceHours);
    if (menu) {
      menu.pickupHint = earliestPickup(data.slots, data.rules, Date.now());
      return menu;
    }
  }
  const config = await storeConfig.getPublic().catch(() => null);
  const hours = config && config.businessHours;
  return (hours && header(config.name, hours.open + '-' + hours.close, config.minAdvanceHours)) ||
    { storeName:'查看门店', storeBusinessHours:'', minAdvanceHours:0, pickupHint:'' };
}

module.exports = { loadMenuSchedule };
