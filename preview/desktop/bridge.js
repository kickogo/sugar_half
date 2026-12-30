'use strict';

const {createStore}=require('./store');
const {createCatalog}=require('../mock/catalog');
const {createDesktop}=require('./main');

// 只在商家演示中装配。商家页面和顾客页面使用同一个商品数组。
function createBridge(seed,link) {
  const local=createStore(seed);
  const store=link ? link(local) : local;
  const uploads=new Map();
  let desktop;
  function chooseMedia(opts,active) {
    const input=document.createElement('input');
    input.type='file';
    input.accept='image/jpeg,image/png,image/webp';
    input.oncancel=()=>opts.fail?.({errMsg:'chooseMedia:fail cancel'});
    input.onchange=async()=>{
      const file=input.files[0];
      try {
        const data=await store.readImage(file);
        if (!active()) return;
        const path='local/'+crypto.getRandomValues(new Uint32Array(4)).join('-')+'.webp';
        uploads.set(path,data);
        opts.success({tempFiles:[{tempFilePath:path,size:file.size}]});
      } catch (_) { opts.fail?.({errMsg:'chooseMedia:fail'}); }
    };
    input.click();
  }
  function uploadFile(opts) {
    const data=uploads.get(opts.filePath);
    if (!data || !/^sugar-half-mp\/product-images\/[\w/-]+\.webp$/.test(opts.cloudPath)) {
      return opts.fail?.({errMsg:'仅支持本地商品图片'});
    }
    const fileID='cloud://local-preview.'+opts.cloudPath;
    store.stage(fileID,data);
    uploads.delete(opts.filePath);
    opts.success({fileID});
  }
  async function call(request,scene,mock,active) {
    if (scene==='normal' && request.name==='mp_catalogAdminService' &&
        ['getPairings','savePairings'].includes(request.data?.action)) {
      if (!active()) throw new Error('已离开推荐管理页面');
      try {
        const {action,config,expectedVersion}=request.data;
        const data=action==='getPairings' ? store.pairings() : await store.savePairings(config,expectedVersion);
        return {result:{success:true,data}};
      } catch (error) {
        return {result:{success:false,code:error.code||'PREVIEW_SAVE_FAILED',errMsg:error.message}};
      }
    }
    if (scene!=='normal' || request.name!=='mp_catalogAdminService' ||
        !['create','update','setStatus','batch'].includes(request.data?.action)) return store.shared ? store.request(request,scene) : mock(request,scene);
    if (!active()) throw new Error('已离开编辑页面');
    try {
      if (request.data.action==='batch') {
        const {jobs}=request.data;
        if (!Array.isArray(jobs) || !jobs.length || jobs.length>50 || new Set(jobs.map(item=>item.goodsId)).size!==jobs.length ||
          !jobs.every(item=>['update','setStatus'].includes(item.action))) throw new Error('批量修改无效');
        await store.mutate(jobs);
        return {result:{success:true,data:{count:jobs.length}}};
      }
      const [result]=await store.mutate([request.data]);
      return {result};
    } catch (error) {
      return {result:{success:false,code:error.code||'PREVIEW_SAVE_FAILED',errMsg:error.message}};
    }
  }
  return {
    store,createCatalog,chooseMedia,uploadFile,call,
    chooseDecorationImage(){
      return new Promise((resolve,reject)=>{
        const input=document.createElement('input');
        input.type='file';
        input.className='decoration-file';
        input.accept='image/jpeg,image/png,image/webp';
        input.hidden=true;
        input.oncancel=()=>{input.remove();resolve(null);};
        input.onchange=async()=>{
          try {resolve(await store.readImage(input.files[0]));}
          catch(error){reject(error);}
          finally {input.remove();}
        };
        document.body.append(input);
        input.click();
      });
    },
    async init(image,mobile,refresh) {
      await store.init(kind=>{if(kind!=='orders') desktop?.refresh();refresh(kind);});
      desktop=createDesktop(store,image,mobile);
    },
    open(pairings=false){desktop.open(pairings ? 'pairings' : 'catalog');}
  };
}

module.exports={createBridge};
