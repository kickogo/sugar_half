'use strict';

// 仅用于独立商家演示或离线手机工程。数据只在本次浏览内有效。
const ok = data => ({success:true,data});
const fail = (code,errMsg) => ({success:false,code,errMsg});
const conflict = () => fail('OPS_CONFLICT','资料已变化，请刷新后重试');
const page = items => ok({items,hasMore:false,nextCursor:null});
const day = 86400000;

function createOperations({profile,club,store,offers,now,orders,goods}) {
  const report = require('./insights').createInsights({goods,orders,now});
  let serial = 0;
  const done = new Map();
  const samples = [
    ['01','小甜',1,0,1680,0], ['02','南风',4,128,5260,12800],
    ['03','云朵',2,46,930,5000], ['04','山茶',5,226,8970,0], ['05','果果',3,86,2560,3600]
  ].map(([id,nickName,level,growth,scores,balanceCents])=>({
    id:'TS0000'+id,nickName,level,growth,scores,balanceCents,memberStatus:'ACTIVE',version:1
  }));
  const events = new Map(samples.map((item,index) => [item.id,
    index ? [{createdAt:now()-index*day,title:'消费赠分',scoresChange:Math.min(240,item.scores)}] : club.history]));
  const cards = ['ACTIVE','BOUND','VOID','EXPIRED'].map((status,i)=>({
    status,id:'demo-'+i,last4:['0628','1196','0732','0568'][i],amountCents:[10000,20000,5000,30000][i],
    createdAt:now()-(i+1)*day,expiresAt:now()+(i===3?-1:364-i)*day,version:1
  }));
  const stock = item => ({id:item._id,title:item.title,requiredScores:item.requiredScores,stock:item.stock,
    status:item.status,redeemCount:item.redeemCount || 0,configured:true,
    version:[item.stock,item.status,item.redeemCount,item.revision].join('-')});
  const voucher = item => ({id:item.id,title:item.title,faceCents:Math.round(item.faceValue*100),
    minSpendCents:item.minSpendCents,days:item.days||30,enabled:item.enabled!==false,version:item.version||0});
  function sync() {
    const row = samples[0];
    const {level,growth,balanceCents} = club.handle({action:'club.summary'}).data;
    Object.assign(row,{level,growth,balanceCents,nickName:profile.nickName,scores:profile.scores,memberStatus:profile.memberStatus});
    row.version = [row.scores,growth,balanceCents,row.memberStatus,club.history.length].join('-');
  }
  function write(action,d) {
    const item = samples.find(row=>row.id===d.id);
    if (action==='adjust' || action==='status') {
      if (!item || item.version!==d.version) return conflict();
      if (action==='adjust') {
        if (item.scores+d.delta<0) return fail('OPS_INSUFFICIENT','可用积分不足');
        const title=d.delta>0?'门店补发积分':'门店扣减积分';
        if (item===samples[0]) club.record('adjust',title,d.delta);
        else {
          item.scores+=d.delta;
          events.get(item.id).unshift({title,scoresChange:d.delta,createdAt:now()});
        }
      } else {
        item.memberStatus = d.memberStatus;
        if (item===samples[0]) profile.memberStatus = d.memberStatus;
      }
      if (item!==samples[0]) item.version++;
    } else if (action==='saveStock') {
      const row=store.find(s=>s._id===d.id);
      if (!row || d.version!==stock(row).version) return conflict();
      Object.assign(row,{status:d.status,stock:d.stock,revision:(row.revision||0)+1});
    } else if (action==='saveOffer') {
      const row=offers.find(o=>o.id===d.id);
      if (!row || d.version!==voucher(row).version) return conflict();
      Object.assign(row,{title:d.title,enabled:d.enabled,faceValue:d.faceCents/100,days:d.days,version:d.version+1,
        minSpendCents:d.minSpendCents,desc:d.minSpendCents?'满'+(d.minSpendCents/100)+'元可用':'无使用门槛'});
    } else if (action==='issueGift') {
      const cardNo='DEMO'+String(++serial).padStart(8,'0'), pin='TEST'+String(serial).padStart(4,'0');
      const row={id:'sample-'+serial,last4:cardNo.slice(-4),version:1,status:'ACTIVE',
        amountCents:d.amountCents,createdAt:now(),expiresAt:now()+day*d.days};
      cards.unshift(row);
      club.issued.set(cardNo+'-'+pin,row);
      return ok({...row,cardNo,pin});
    } else if (action==='voidGift') {
      const row=cards.find(c=>c.id===d.id);
      if (!row || row.status!=='ACTIVE' || row.version!==d.version || row.expiresAt<=now()) return conflict();
      row.status='VOID';
      row.version++;
    } else return fail('FORBIDDEN_ACTION','不支持的预览操作');
    return ok({});
  }
  return (data,scene) => {
    if (data.action==='redeemBenefit') {
      const row=club.benefits.find(b=>b.benefitCode===data.benefitCode);
      if (!row || row.status!=='ACTIVE' || row.expiresAt<=now()) return fail('BENEFIT_UNAVAILABLE','权益码无效或已使用');
      row.status='USED';
      return ok({status:'USED'});
    }
    sync();
    const action=data.action.slice(4);
    if (action==='insights') return ok(report(data.days,scene==='empty'));
    if (scene==='empty') return page([]);
    if (action==='members') return page(samples.filter(s=>!data.query || s.nickName===data.query));
    if (action==='member') {
      const row=samples.find(s=>s.id===data.id);
      return row ? ok({...row,logs:events.get(row.id).slice(0,10)}) : conflict();
    }
    if (action==='stock') return page(store.map(stock));
    if (action==='offers') return page(offers.map(voucher));
    if (action==='gifts') return page(cards);
    if (!data.requestId) return fail('OPS_INVALID','请确认请求');
    if (done.has(data.requestId)) return done.get(data.requestId);
    const result=write(action,data);
    if (result.success) {
      const {amountCents,last4,expiresAt}=result.data;
      done.set(data.requestId,action==='issueGift'?ok({replayed:true,amountCents,last4,expiresAt}):result);
    }
    return result;
  };
}

module.exports={createOperations};
