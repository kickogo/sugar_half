'use strict';

const {rangeFor,summarize} = require('../../backend/club/benefitService/insights-core');
const DAY = 86400000;

// 商家预览专用历史样本，固定分布，刷新报表不会改变已有交易。
// 统计口径与正式服务共用。模拟支付只投影到这份内存副本，原订单保留 test 标志。
function sampleHistory(catalog,now) {
  const {from} = rangeFor(1,now);
  const orders=[], users=[];
  let seed=314159;
  const pick = limit => {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    return Math.floor(seed/4294967296*limit);
  };
  const choices = [0,0,0,0,1,1,1,2,2,2,3,3,4,4,5,6,7];
  for (let day=59;day>=0;day--) {
    const date=from-day*DAY;
    const count=day===0 ? 10 : 9+pick(13)+(day<7?5:0)+(day%7===3?7:0);
    const time=()=>date+(day ? 8*3600000+pick(13*3600000) : pick(now-date+1));
    for(let i=0; i<count; i++) {
      const index=choices[pick(choices.length)] % catalog.length;
      const product=catalog[index];
      const quantity=pick(10)===0 ? 2 : 1;
      const unitPriceCents=product.priceCents ?? Math.round(product.price*100);
      const subtotal=unitPriceCents*quantity;
      const couponCents=pick(3)===0 ? 1500 : 0;
      const discountCents=pick(3)===0 ? Math.round(subtotal*0.04) : 0;
      const balanceUsedCents=pick(12)===0 ? 5000 : 0;
      const shipping=pick(4)===0 ? 1200 : 0;
      orders.push({status:'FINISHED',paidAt:time(),paymentMode:'production',
        totalPriceCents:subtotal+shipping-couponCents-discountCents-balanceUsedCents,
        items:[{goodsId:product.goodsId || product._id || 'goods-'+(index+1),name:product.name,unitPriceCents,quantity}],
        club:{couponCents,discountCents,balanceUsedCents},refundStatus:pick(31)===0?'SUCCEEDED':'NONE'});
    }
    const signups=2+pick(7);
    for(let i=0;i<signups;i++) users.push({createdAt:time()});
  }
  return {orders,users};
}

function createInsights({goods,orders,now}) {
  let history;
  return (days,empty) => {
    const time=now();
    if (!history) history=sampleHistory(goods,time);
    const current=orders.filter(row=>row.paidAt).map(row=>({...row,paymentMode:'production'}));
    const result=summarize({days,now:time,users:empty?[]:history.users,orders:empty?[]:history.orders.concat(current)});
    return {...result,simulated:true};
  };
}

module.exports={createInsights};
