'use strict';

const {defaults,normalize,STORAGE,STORY_LAYOUTS,STORY_TONES,isImage,validLink}=require('../utils/decoration');

const text=(v,n)=>typeof v==='string' && Array.from(v).length<=n && !/[\x00-\x1f\x7f]/.test(v);
const keys=(v,names)=>v && typeof v==='object' && !Array.isArray(v) &&
  Object.keys(v).length===names.length && names.every(name=>Object.prototype.hasOwnProperty.call(v,name));

function validate(value,checkImage=isImage) {
  const model=defaults();
  const fail=msg=>{throw new Error(msg);};
  if (!value || !/^#[0-9a-f]{6}$/i.test(value.theme) || !text(value.announcement,60) || !checkImage(value.logo)) fail('请检查品牌标志、主题色和门店公告');
  if (!Array.isArray(value.posters) || !value.posters.length || value.posters.length>8) fail('请保留 1 至 8 张首页海报');
  const ids=new Set();
  for (const row of value.posters) {
    if (!row || typeof row.id!=='string'||!/^[\w-]{1,64}$/.test(row.id)||ids.has(row.id) ||
        !text(row.title,30)||!row.title.trim()||!checkImage(row.src)||!validLink(row.link)) fail('请检查首页海报的图片、名称与跳转');
    ids.add(row.id);
  }
  const sections=new Set(model.sections.map(row=>row.id));
  if (!Array.isArray(value.sections)||!value.sections.every(row=>row && sections.delete(row.id)&&typeof row.visible==='boolean') ||
      sections.size || !value.sections.some(row=>row.visible)) fail('请保留至少一个首页区块');
  for (const group of ['slots','banners']) {
    const names=Object.keys(model[group]);
    if (!keys(value[group],names)) fail('展示位不完整，请重新打开');
    for (const name of names) {
      const item=value[group][name], banner=group==='banners';
      if (!keys(item,Object.keys(model[group][name])) || typeof item.visible!=='boolean' ||
          !text(item.title,16) || !validLink(item.link) || (!(banner && item.src==='') && !checkImage(item.src))) fail('请检查展示位图片、标题和跳转');
      const story=name==='stories';
      if (story && (!STORY_LAYOUTS.some(v=>v.id===item.layout) || !STORY_TONES.some(v=>v.id===item.tone))) {
        fail('请选择品牌资讯版式和文字颜色');
      }
      const needsTitle=!banner && !(story && item.layout==='image');
      if ((needsTitle && !item.title.trim()) || (!banner && (!text(item.caption,32) || !text(item.cta,12)))) {
        fail('请填写展示位标题并检查文字长度');
      }
    }
  }
  return normalize(value);
}

function snapshot(state={}) {
  return {
    revision:state.revision||0,
    draft:normalize(state.draft||state.published),
    published:normalize(state.published),
    history:(state.history||[]).slice(0,5).map(row=>({at:row.at,value:normalize(row.value)}))
  };
}
function read(client) {
  const state=client.readDecoration?client.readDecoration():client.getStorageSync(STORAGE);
  return snapshot(state||{});
}
function updated(state,value,publish,revision) {
  if ((state.revision||0)!==revision) throw new Error('其他页面已更新装修，请重新载入后再试');
  const next=snapshot(state);
  next.draft=validate(value);
  if (publish) {
    next.history=[{at:Date.now(),value:next.published},...next.history].slice(0,5);
    next.published=normalize(next.draft);
  }
  next.revision++;
  return next;
}
async function save(client,value,publish,revision) {
  if (client.writeDecoration) {
    await client.writeDecoration(validate(value),publish,revision);
  } else {
    const next=updated(read(client),value,publish,revision);
    try { client.setStorageSync(STORAGE,next); }
    catch (_) {throw new Error('保存失败，请检查可用存储空间');}
  }
  return read(client);
}
function chooseImage(client) {
  if (client.chooseDecorationImage) return client.chooseDecorationImage();
  return new Promise((resolve,reject)=>{
    client.chooseMedia({count:1,mediaType:['image'],sizeType:['compressed'],sourceType:['album','camera'],
      fail:e=>/cancel/.test(e.errMsg||'')?resolve(null):reject(new Error('未能读取图片，请重试')),
      success:res=>{
        const file=res.tempFiles[0];
        if (!file||file.size>10*1024*1024) return reject(new Error('请选择 10 MB 以内的图片'));
        const fs=client.getFileSystemManager();
        fs.saveFile({tempFilePath:file.tempFilePath,
          success:result=>resolve(result.savedFilePath),
          fail:()=>reject(new Error('图片保存失败，请检查可用空间'))});
      }
    });
  });
}
module.exports={snapshot,read,validate,save,updated,chooseImage};
