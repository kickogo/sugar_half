'use strict';

// 仅在可信内网使用虚构资料。所有设备共用一个演示身份，服务停止后丢弃全部状态。
const http = require('node:http');
const { networkInterfaces } = require('node:os');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { build } = require('./build');
const { createStore } = require('./desktop/store');
const { createMock } = require('./mock');
const { createCatalog } = require('./mock/catalog');
const { createOperations } = require('./mock/operations');
const { CATALOG, OFFERS } = require('../backend/club/benefitService/catalog');
const seed = require('./demo-goods');

const LIMIT = 64 * 1024 * 1024;
const ORDER_WRITES = new Set(['create','operate','payment.create','refund.request','refund.review','refund.retry','staff.orderAdvance']);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const only = (value,keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const invalid = () => failure(400,'INVALID_ARGUMENT','请检查演示请求的内容');
const oversized = () => failure(413,'PAYLOAD_TOO_LARGE','提交内容超过 64 MB，请减少图片数量后重试');
function failure(status,code,message) {
  throw Object.assign(new Error(message),{status,code});
}
function privateHosts() {
  return Object.entries(networkInterfaces()).sort(([a],[b]) =>
    Number(/wi-?fi|wlan|无线/i.test(b))-Number(/wi-?fi|wlan|无线/i.test(a)))
    .flatMap(([,list]) => list.filter(i => !i.internal && i.family === 'IPv4' &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)).map(i => i.address));
}

async function readRequest(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    failure(415,'INVALID_CONTENT_TYPE','仅支持 JSON 请求');
  }
  if (Number(req.headers['content-length']) > LIMIT) oversized();
  let size = 0;
  const parts = [];
  for await (const part of req.iterator({destroyOnReturn:false})) {
    size += part.length;
    if (size > LIMIT) oversized();
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { invalid(); }
}

// 图片只能来自预览包、当前会话中已保存的商品或表单内的压缩图片，不接收独立上传。
function image(src, uploads) {
  return typeof src === 'string' && (Object.hasOwn(uploads,src) ||
    /^\/image\/[\w/\u4e00-\u9fff-]+\.(?:jpe?g|png|webp)$/i.test(src) ||
    (src.length < 14 * 1024 * 1024 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(src)));
}

function validateJobs(jobs, uploads) {
  if (!Array.isArray(jobs) || !jobs.length || jobs.length > 50) invalid();
  for (const job of jobs) {
    if (!only(job,['action','goodsId','expectedVersion','status','product'])) invalid();
    if (['create','update'].includes(job.action)) {
      const p = job.product;
      if (!object(p) || !image(p.imageUrl,uploads) || !Array.isArray(p.detailImageUrls) ||
          p.detailImageUrls.length > 2 || !p.detailImageUrls.every(src => image(src,uploads)) ||
          new Set([p.imageUrl,...p.detailImageUrls]).size !== 1+p.detailImageUrls.length) {
        failure(400,'INVALID_IMAGE','请检查商品主图和详情图');
      }
    } else if (!['setStatus','archive','restore'].includes(job.action) || 'product' in job) invalid();
  }
}

const decorAdmin=require('../miniprogram/services/decoration-admin');
function validateDecor(value,publish,state) {
  if (typeof publish!=='boolean' || !only(value,['theme','logo','wechatQr','announcement','posters','sections','slots','banners'])) invalid();
  try {
    decorAdmin.validate(value,src=>image(src,state.uploads));
  } catch (_) {
    failure(400,'INVALID_DECOR','请检查装修图片、展示位和跳转设置');
  }
}

function createSession() {
  const store = createStore(seed);
  const scores = CATALOG.map(row => ({...row,status:1,stock:100}));
  const mock = createMock({createCatalog,createOperations,readPairings:store.pairings,goods:store.goods,scores,offers:OFFERS});
  let activity = 0;
  return async data => {
    if (!object(data)) invalid();
    const {kind,revision,jobs,value,publish,request,scene} = data;
    if (kind === 'mock') {
      if (!only(data,['kind','request','scene']) || !only(request,['name','data']) ||
          ![undefined,'normal','empty','error'].includes(scene)) invalid();
      const action = request.data?.action;
      if (request.name === 'mp_catalogAdminService' && !['list','get'].includes(action)) {
        failure(403,'FORBIDDEN_ACTION','商品修改请通过商品管理保存');
      }
      let reply;
      try { reply = mock(request,scene); }
      catch { failure(400,'MOCK_FAILED',scene === 'error' ? '模拟加载失败' : '不支持本次演示操作'); }
      const replay = reply.result.data?.idempotentReplay || reply.result.data?.idempotent;
      if (request.name === 'mp_orderService' && ORDER_WRITES.has(action) && reply.result.success && !replay) activity++;
      return reply;
    }
    if (kind === 'sync' && only(data,['kind','revision'])) {
      return {state:revision === store.revision() ? null : store.snapshot(),activity};
    }
    if (!['products','decor','attribute','pairings'].includes(kind)) invalid();
    if (revision !== store.revision()) failure(409,'VERSION_CONFLICT','其他设备已保存更改，请刷新后再试');
    if (kind==='pairings') {
      if (!only(data,['kind','revision','config','expectedVersion'])) invalid();
      const results=await store.savePairings(data.config,data.expectedVersion);
      return {state:store.snapshot(),results,activity};
    }
    if (kind==='attribute') {
      if (!only(data,['kind','revision','job']) || !only(data.job,['action','key','name','options','expectedVersion'])) invalid();
      try { await store.writeAttribute(data.job); }
      catch (error) { failure(400,'INVALID_ATTRIBUTE',error.message); }
      return {state:store.snapshot(),activity};
    }
    const state = store.snapshot();
    if (kind === 'products') {
      if (!only(data,['kind','revision','jobs'])) invalid();
      validateJobs(jobs,state.uploads);
      const results = await store.mutate(jobs);
      return {state:store.snapshot(),results,activity};
    }
    if (!only(data,['kind','revision','value','publish'])) invalid();
    validateDecor(value,publish,state);
    await store.saveDecor(value,publish);
    return {state:store.snapshot(),activity};
  };
}

async function startServer({host = '127.0.0.1',port = 0} = {}) {
  if (host !== '127.0.0.1' && (!process.argv.includes('--lan') || !privateHosts().includes(host))) {
    throw new Error('默认仅限本机。局域网演示请使用 --lan 并选择本机私有 IPv4 地址');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口号无效');
  const path = '/' + randomBytes(24).toString('base64url') + '/';
  const session = createSession();
  const pages = new Map();
  let origin;
  const server = http.createServer({requestTimeout:60000}, async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    try {
      if ('http://' + req.headers.host !== origin) failure(403,'INVALID_HOST','请使用当前演示地址');
      if (req.method === 'GET' && (req.url === path+'admin' || req.url === path+'mobile')) {
        if (!pages.has(req.url)) pages.set(req.url,build({merchant:true,desktop:req.url === path+'admin',shared:true}));
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end(pages.get(req.url));
      }
      if (req.method !== 'POST' || req.url !== path+'api') failure(404,'NOT_FOUND','演示地址无效或已过期');
      if (req.headers.origin !== origin) failure(403,'INVALID_ORIGIN','请从当前演示页面操作');
      res.end(JSON.stringify(await session(await readRequest(req))));
    } catch (error) {
      req.resume();
      const business = error.code && /^(INVALID_|VERSION_|GOODS_|PRODUCT_)/.test(error.code);
      res.statusCode = error.status || (business ? 400 : 500);
      res.end(JSON.stringify(error.status || business ? {error:error.message,code:error.code} :
        {error:'演示操作失败，请刷新后重试',code:'PREVIEW_ERROR'}));
    }
  });
  server.listen(port,host);
  await once(server,'listening');
  origin = new URL('http://' + host + ':' + server.address().port).origin;
  return {server,base:origin+path};
}

if (require.main === module) {
  const lan = process.argv.indexOf('--lan');
  const host = lan === -1 ? '127.0.0.1' : process.argv[lan+1] || privateHosts()[0];
  if (!host) {
    console.error('未找到本机私有 IPv4 地址，请先连接可信的局域网');
    process.exitCode = 1;
  } else startServer({host}).then(({base}) => {
    if (process.platform==='win32' && process.argv.includes('--open')) {
      const {spawn}=require('node:child_process');
      const browser=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
        'Start-Process -FilePath $env:TOSWEET_PREVIEW_URL'],{
        env:{...process.env,TOSWEET_PREVIEW_URL:base+'admin'},windowsHide:true,stdio:'ignore'
      });
      browser.on('error',()=>console.log('请使用浏览器打开下方电脑后台链接'));
    }
    console.log('仅供可信内网演示，请只填写虚构资料，持有链接者均可操作。重启后数据清空，按 Ctrl+C 停止。');
    console.log('电脑端 ' + base + 'admin\n手机端 ' + base + 'mobile');
  }).catch(() => {
    console.error('启动失败，请检查所选地址是否为本机的私有 IPv4 地址。');
    process.exitCode = 1;
  });
}

module.exports = { startServer };
