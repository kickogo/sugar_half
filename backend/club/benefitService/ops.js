'use strict';

const { createHash } = require('node:crypto');
const { makeRequestId } = require('./core');
const { hash, log } = require('./observability');
const actions = {
  ...require('./ops-insights').actions,
  ...require('./ops-members').actions, ...require('./ops-stock').actions,
  ...require('./ops-offers').actions, ...require('./ops-gifts').actions
};
const reads = {
  insights:['days'],
  members:['cursor','query'], member:['id'], stock:[], offers:[], gifts:['cursor']
};
const writes = {
  adjust:['id','version','delta'], status:['id','version','memberStatus'],
  saveStock:['id','version','stock','status'],
  saveOffer:['id','version','title','faceCents','minSpendCents','days','enabled'],
  issueGift:['amountCents','days'], voidGift:['id','version']
};
const restricted = new Set(['status','issueGift','voidGift']);
const digest = (...fields) => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const fail = (code,errMsg) => ({success:false,code,errMsg});
const invalid = () => fail('OPS_INVALID','请检查请求参数、操作原因或请求编号');

async function authorized(tx,openid,action) {
  const {data} = await tx.collection('roles').where({_openid:openid}).limit(2).get();
  const role = data.length === 1 && data[0].role;
  if (role === 'super_admin' || (role === 'admin' && !restricted.has(action))) return role;
  return null;
}

async function run(db,openid,event,action,now) {
  const write = Object.hasOwn(writes,action);
  if (!write && !Object.hasOwn(reads,action)) return fail('FORBIDDEN_ACTION','不支持的管理操作');
  const fields = write ? [...writes[action],'reason','requestId'] : reads[action];
  const accepted = new Set(['action','userInfo','tcbContext',...fields]);
  if (Object.keys(event).some(k=>!accepted.has(k))) return invalid();
  if (write && (!makeRequestId(event.requestId) || typeof event.reason !== 'string' || !event.reason.trim() ||
      event.reason.length > 100 || /[\u0000-\u001f\u007f-\u009f]/.test(event.reason))) return invalid();
  const tx = await db.startTransaction();
  let committed = false;
  try {
    const role = await authorized(tx,openid,action);
    if (!role) return fail('FORBIDDEN','无此项管理权限');
    const operatorHash = digest(openid);
    const context = {tx,role,command:db.command,operatorHash,event,now,secret:process.env.MP_CLUB_SECRET};
    if (action === 'insights') {
      // 跨页只读统计不使用会反复重放全部结果的交易通道。返回前复核操作人权限。
      const data = await actions.insights({...context,db});
      if (!await authorized(db,openid,action)) return fail('FORBIDDEN','经营数据权限已变更');
      return {success:true,data};
    }
    if (!write) return {success:true,data:await actions[action](context)};

    const idempotencyKey = digest(event.requestId);
    const _id = 'club_ops_' + digest(operatorHash,idempotencyKey);
    const requestHash = digest(action,...fields.map(field=>event[field]));
    const records = tx.collection('idempotency_records');
    const prior = (await records.doc(_id).get()).data;
    if (prior) {
      if (prior.domain !== event.action || prior.ownerHash !== operatorHash || prior.requestHash !== requestHash ||
          prior.status !== 'DONE') return fail('REQUEST_CONFLICT','请求编号已用于其他操作，请刷新核对');
      return {success:true,idempotent:true,data:prior.result};
    }
    const data = await actions[action](context);
    // 卡号和密码仅在本次成功提交后显示一次。任何重放、审计与日志都不包含卡密。
    const result = action === 'issueGift'
      ? {replayed:true,last4:data.last4,amountCents:data.amountCents,expiresAt:data.expiresAt}
      : {};
    await records.add({data:{_id,domain:event.action,ownerHash:operatorHash,idempotencyKey,requestHash,result,
      status:'DONE',createdAt:now,updatedAt:now}});
    const target = action === 'issueGift' ? data.id : event.id;
    const changes = {};
    for (const key of ['delta','memberStatus','stock','status','faceCents','minSpendCents','amountCents','days','enabled']) {
      if (Object.hasOwn(event,key)) changes[key] = event[key];
    }
    await tx.collection('audit_events').add({data:{
      _id,actorHash:operatorHash,action:event.action,resourceType:'club',resourceId:digest(target),changes,
      resultCode:'SUCCESS',reason:event.reason.trim(),createdAt:now
    }});
    await tx.commit();
    committed = true;
    return {success:true,data:action === 'issueGift' ? data : result};
  } finally {
    if (!committed) await tx.rollback();
  }
}

async function handle(db,openid,event) {
  if (process.env.MP_CLUB_ENABLED !== 'true') return fail('CLUB_DISABLED','会员服务未启用');
  if (process.env.FEATURE_STAFF_ENABLED !== 'true') return fail('FORBIDDEN','工作台未启用');
  const now = Date.now();
  const action = event.action.slice(4);
  let response;
  try {
    response = await run(db,openid,event,action,now);
  } catch (error) {
    const expected = /^OPS_[A-Z_]+$/.test(error.code) ||
      ['CLUB_DATA_INVALID','CLUB_DUPLICATE','CLUB_NOT_CONFIGURED','INSUFFICIENT_SCORES'].includes(error.code);
    response = expected ? fail(error.code,error.message) : fail('OPS_FAILED','操作结果未确认，请刷新核对后再试');
  }
  log(response.code === 'OPS_FAILED' ? 'error' : 'log','benefitService',
    Object.hasOwn(actions,action) ? event.action : 'ops.unknown',
    {userHash:hash(openid),durationMs:Date.now()-now,errorCode:response.code || 'OK'});
  return response;
}
module.exports = {handle};
