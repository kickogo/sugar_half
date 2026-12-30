'use strict';

const {changeGroups}=require('../../miniprogram/utils/attribute-groups');
const { createCatalog, readPairings, updatePairings } = require('../mock/catalog');

const {CATEGORIES:categories}=require('../../miniprogram/utils/catalog-maintenance');
const defaults = require('../../miniprogram/utils/decoration').defaults();
const decorAdmin=require('../../miniprogram/services/decoration-admin');
const clone = value => structuredClone(value);
const DB_NAME = 'tosweet-merchant-preview-v1';
const conflict = () => new Error('其他页面已更新商品或装修，请刷新后再试');
function openDatabase() {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB_NAME,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('shop');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

function transaction(db, proposed) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('shop',proposed?'readwrite':'readonly');
    const store=tx.objectStore('shop');
    const request=store.get('state');
    let stale=false;
    request.onsuccess=()=>{
      if (!proposed) return;
      if ((request.result?.revision||0)!==proposed.revision-1) {
        stale=true;
        tx.abort();
      } else store.put(proposed,'state');
    };
    tx.oncomplete=()=>resolve(proposed || request.result);
    tx.onabort=()=>reject(stale ? conflict() : new Error('本地保存失败，请检查浏览器可用空间'));
  });
}

async function readImage(file) {
  if (!file || !['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>10*1024*1024) {
    throw new Error('请上传 10 MB 内的 JPG、PNG 或 WebP 图片');
  }
  const image=await createImageBitmap(file);
  try {
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1280/Math.max(image.width,image.height));
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    const result=canvas.toDataURL('image/webp',0.86);
    if (!result.startsWith('data:image/')) throw new Error('图片无法读取');
    return result;
  } finally { image.close(); }
}

function createStore(seed) {
  const goods=clone(seed);
  createCatalog(goods,Date.now);
  let state={revision:0,groups:[],goods:clone(goods),uploads:{},
    decoration:{draft:clone(defaults),published:clone(defaults),history:[]}};
  let db, channel, writing=false;
  const pending=new Map();
  function accept(next) {
    next.decoration=decorAdmin.snapshot(next.decoration);
    state=next;
    goods.splice(0,goods.length,...clone(state.goods));
  }
  async function init(refresh) {
    try {
      db=await openDatabase();
      const value=await transaction(db);
      if (value) accept(value);
    } catch (_) { db=null;return; }
    async function sync() {
      if (writing) return;
      const value=await transaction(db).catch(()=>null);
      if (value && value.revision>state.revision && !writing) {
        accept(value);
        refresh();
      }
    }
    if (typeof BroadcastChannel!=='undefined' && db) {
      channel=new BroadcastChannel(DB_NAME);
      channel.onmessage=sync;
    }
    window.addEventListener('focus',sync);
  }
  async function change(operation) {
    if (writing) throw new Error('正在保存，请稍后再试');
    writing=true;
    try {
      const next=clone(state);
      const result=operation(next);
      next.revision++;
      if (db) await transaction(db,next);
      accept(next);
      for (const id of pending.keys()) if (Object.hasOwn(next.uploads,id)) pending.delete(id);
      channel?.postMessage(next.revision);
      return result;
    } finally {writing=false;}
  }
  function saveDecor(value,publish,revision=state.decoration.revision||0) {
    return change(next=>{
      next.decoration=decorAdmin.updated(next.decoration,value,publish,revision);
    });
  }
  // 普通商品的创建、更新、上下架均复用手机端校验。整个批次成功后才交换数据。
  function mutate(jobs) {
    jobs=clone(jobs);
    return change(next=>{
      const route=createCatalog(next.goods,Date.now);
      const results=[];
      for (const job of jobs) {
        if (job.action==='archive' || job.action==='restore') {
          const row=next.goods.find(item=>item.goodsId===job.goodsId);
          if (!row || row.version!==job.expectedVersion) throw conflict();
          row.archived=job.action==='archive';
          row.status=0;
          row.version++;
          row.updatedAt=Date.now();
          continue;
        }
        if (job.product) {
          const persist=src=>{
            if (pending.has(src)) next.uploads[src]=pending.get(src);
            if (/^data:image\/(webp|jpeg|png);base64,/.test(src)) {
              const id='cloud://local-preview.sugar-half-mp/product-images/'+crypto.randomUUID()+'.webp';
              next.uploads[id]=src;
              return id;
            }
            return src;
          };
          job.product.imageUrl=persist(job.product.imageUrl);
          job.product.detailImageUrls=(job.product.detailImageUrls||[]).map(persist);
        }
        const response=route(job);
        if (!response.success) throw Object.assign(new Error(response.errMsg || '保存失败'),{code:response.code});
        results.push(response);
      }
      return results;
    });
  }
  function savePairings(config,expectedVersion) {
    return change(next=>{
      next.pairings=updatePairings(next.pairings,next.goods,config,expectedVersion);
      return readPairings(next.pairings,next.goods);
    });
  }
  return {init,goods,mutate,saveDecor,readImage,savePairings,
    pairings:()=>readPairings(state.pairings,state.goods),
    snapshot:()=>clone(state),
    revision:()=>state.revision,
    acceptSnapshot:next=>{if(next.revision>=state.revision) accept(next);},
    persistent:()=>!!db,
    products:()=>clone(state.goods),
    attributeGroups:()=>clone(state.groups||[]),
    writeAttribute:job=>change(next=>{next.groups=changeGroups(next.groups||[],job);}),
    categories:()=>clone(categories),
    decoration:()=>clone(state.decoration),
    decorationRevision:()=>state.decoration.revision||0,
    published:()=>state.decoration.published,
    resolve:id=>state.uploads[id] || pending.get(id),
    stage:(id,data)=>pending.set(id,data)
  };
}
module.exports={createStore,readImage};
