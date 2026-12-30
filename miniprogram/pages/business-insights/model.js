'use strict';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const PERIODS = [{ days:1, title:'今日' }, { days:7, title:'近 7 天' }, { days:30, title:'近 30 天' }];
const METRICS = [
  { key:'netCents', title:'营业额' },
  { key:'orderCount', title:'订单' },
  { key:'newMembers', title:'新增会员' }
];
const totals = [
  'grossCents','refundCents','netCents','wechatCents','balanceCents','paidCount','refundCount',
  'orderCount','averageCents','newMembers','couponOrders','couponCents','discountCents','couponSalesCents'
];
const valid = value => Number.isSafeInteger(value) && value >= 0;
const pad = n => String(n).padStart(2,'0');
const money = cents => '¥' + Math.floor(cents / 100) + '.' + pad(cents % 100);
const date = at => new Date(at + 8 * HOUR).toISOString();
const md = at => date(at).slice(5,10).replace('-','/');
const hour = at => date(at).slice(11,13) + ':00';

function check(value) {
  if (!value) throw Object.assign(new Error('经营数据不完整，请刷新重试'), { code:'REPORT_INVALID' });
}

function validate(report,days) {
  check(report && report.days === days && PERIODS.some(item => item.days === days));
  const {asOf,from,previousFrom,series,current,previous,products} = report;
  check([asOf,from,previousFrom].every(valid) && asOf < 8640000000000000 - 8*HOUR);
  const midnight = Math.floor((asOf + 8*HOUR)/DAY)*DAY - 8*HOUR;
  check(from === midnight - (days-1)*DAY && previousFrom === from-days*DAY);
  for (const row of [current,previous]) {
    check(row && totals.every(key=>valid(row[key])));
    check(row.grossCents-row.refundCents === row.netCents && row.netCents-row.wechatCents === row.balanceCents);
    check(row.paidCount-row.refundCount === row.orderCount && row.couponOrders <= row.orderCount);
    check(row.couponSalesCents <= row.netCents);
  }
  const step = days===1 ? HOUR : DAY;
  check(Array.isArray(series) && series.length === 1+Math.floor((asOf-from)/step));
  series.forEach((row,i) => check(row && row.at===from+i*step && METRICS.every(m=>valid(row[m.key]))));
  for (const {key} of METRICS) check(series.reduce((sum,row)=>sum+row[key],0) === current[key]);
  check(Array.isArray(products) && products.length <= 10);
  for (const row of products) {
    check(row && typeof row.name==='string' && row.name.trim() && valid(row.amountCents) && valid(row.quantity) && row.quantity>0);
  }
}

function comparison(value,baseline) {
  if (value===baseline) return '持平';
  if (!baseline) return '上期为 0';
  const percent = Math.abs(value-baseline)/baseline*100;
  return (value>baseline ? '↑ ' : '↓ ') + (percent<0.05 ? '<0.1' : percent.toFixed(1)) + '%';
}

function overview(data,days) {
  validate(data,days);
  const {from,asOf,previousFrom,current:c,previous:p,products,series} = data;
  const peak = Math.max(1,...products.map(row=>row.quantity));
  const previousDates = days===1 ? md(previousFrom) : md(previousFrom)+' – '+md(from-DAY);
  return {
    simulated:data.simulated===true,
    dateLabel:(days===1 ? '' : md(from)+' – ')+md(asOf),
    clock:date(asOf).slice(11,16),
    previousDates, baseline:days===1 ? '昨日' : '上期',
    net:money(c.netCents), previous:money(p.netCents), change:comparison(c.netCents,p.netCents),
    kpis:[
      {label:'有效订单',value:c.orderCount+' 单',change:comparison(c.orderCount,p.orderCount)},
      {label:'客单价',value:c.orderCount ? money(c.averageCents) : '—',
        change:c.orderCount && p.orderCount ? comparison(c.averageCents,p.averageCents) : '暂无对比'},
      {label:'新增会员',value:c.newMembers+' 人',change:comparison(c.newMembers,p.newMembers)}
    ],
    empty:c.paidCount===0 && c.newMembers===0,
    gross:money(c.grossCents),paid:c.paidCount,refunded:c.refundCount,refund:money(c.refundCents),
    wechat:money(c.wechatCents),balance:money(c.balanceCents),
    wechatWidth:c.netCents ? Math.round(c.wechatCents/c.netCents*100) : 0,
    hasRevenue:c.netCents>0, hasOrders:c.orderCount>0,
    marketing:[
      {label:'用券订单', value:c.couponOrders+' 单'},
      {label:'用券订单占比', value:c.orderCount ? (100*c.couponOrders/c.orderCount).toFixed(1)+'%' : '—'},
      {label:'优惠券抵扣',value:money(c.couponCents)},
      {label:'会员折扣',value:money(c.discountCents)}
    ],
    couponSales:money(c.couponSalesCents),
    products:products.map(({name,quantity,amountCents},i)=>({
      rank:i+1,name,quantity,amount:money(amountCents),width:Math.max(1,Math.round(quantity/peak*100))
    })),
    series:series.map(({at,netCents,orderCount,newMembers})=>({at,netCents,orderCount,newMembers}))
  };
}

function chart(series,days,key) {
  const peak = Math.max(...series.map(item=>item[key]));
  const unit = key==='orderCount' ? ' 单' : ' 人';
  const label = n => key==='netCents' ? money(n) : n + unit;
  const points = series.map((item,index) => {
    const value = item[key];
    const tick = days===1 ? hour(item.at) : md(item.at);
    return {index,tick,value:label(value),height:value ? Math.max(2,Math.round(value / peak * 100)) : 0};
  });
  const ticks = points.length>7 ? [points[0],points[Math.floor(points.length/2)],points[points.length-1]] : points;
  let last = series.length-1;
  if (days!==1 && peak) while (last>0 && !series[last][key]) last--;
  return {metric:key,points,ticks,peak:label(peak),selected:points[last]};
}

module.exports = { PERIODS,METRICS,overview,chart };
