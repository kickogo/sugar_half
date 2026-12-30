'use strict';

const CATEGORIES = require('../constants/catalog-categories');
const LINKS=[
  ['none','不跳转'],['goods','点单页'],['collection','蛋糕图鉴'],
  ['stories','品牌资讯'],['rewards','领券中心'],['scores','积分商城']
].map(([id,name])=>({id,name}));
const STORY_COVER='/image/banners/cake_01.jpg';
// 内置照片备有两种构图，换边时蛋糕上的文字保持正向。商家图片原样使用。
function storyImage(slot) {
  return slot.layout==='right' && slot.src===STORY_COVER ? '/image/banners/stories-left.jpg' : slot.src;
}
const STORY_LAYOUTS=[
  {id:'left',name:'文字居左'}, {id:'right',name:'文字居右'}, {id:'image',name:'纯图片'}
];
const STORY_TONES=[{id:'dark',name:'深色字'}, {id:'light',name:'浅色字'}];
const STORAGE='tosweet.store.decoration.v2';
const validLink=key=>LINKS.some(item=>item.id===key);
function navigate(client,link) {
  if (!validLink(link)||link==='none') return;
  if (link==='goods') return client.switchTab({url:'/pages/goods/goods'});
  const url=link==='rewards'?'/pages/gifts/gifts?view=welcome':'/pages/'+link+'/'+link;
  return client.navigateTo({url});
}

// 配色跟随图片路径。运营调整顺序或替换海报后不沿用旧图的配色。
function posterCover(poster) {
  const match = poster && /^\/image\/brand\/poster-([123])\.jpg$/.exec(poster.src);
  return match ? match[1] : '';
}

function defaults() {
  const card=(src,title,caption,link,cta='')=>({src,title,caption,link,cta,visible:true});
  const banners={};
  for (const {id} of CATEGORIES) banners[id]={visible:id!=='birthday',title:'',src:'',link:'collection'};
  return {
    logo:'/image/brand/logo-light.png',theme:'#761f26',announcement:'',
    wechatQr:'',
    posters:['把相聚装进蛋糕','爱意，层层叠叠','草莓正当甜'].map((title,i)=>({
      id:'poster-'+i,title,src:'/image/brand/poster-'+(i+1)+'.jpg',link:'none'
    })),
    sections:['fulfillment','benefits','contact','stories','store'].map(id=>({id,visible:true})),
    slots:{
      stories:{...card(STORY_COVER,'品牌资讯','ToSweet Stories','stories'), layout:'left', tone:'dark'},
      collection:card('/image/goods/商品_08.jpg','蛋糕图鉴','ToSweet Collection','collection','查看图鉴'),
      rewards:card('/image/brand/category-voucher.png','会员福利','ToSweet Club','rewards','进入领券中心'),
      myCollection:card('/image/goods/商品_08.jpg','甜讯蛋糕图鉴','ToSweet Collection','collection'),
      myStories:card('/image/goods/商品_03.jpg','甜讯品牌手记','ToSweet Journal','stories'),
      myRewards:card('/image/goods/商品_04.jpg','领券中心','ToSweet Club','rewards')
    }, banners
  };
}

function isImage(src) {
  return typeof src==='string' && (/^\/image\/[\w/\u4e00-\u9fff-]+\.(?:png|jpe?g|webp)$/i.test(src) ||
    /^(?:wxfile:\/\/|https?:\/\/(?:store|usr)\/)[\w/.-]+$/.test(src) ||
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(src));
}
function normalize(value) {
  const out=defaults();
  if (!value || typeof value!=='object') return out;
  if (/^#[0-9a-f]{6}$/i.test(value.theme)) out.theme=value.theme;
  if (isImage(value.logo)) out.logo=value.logo;
  if (isImage(value.wechatQr)) out.wechatQr=value.wechatQr;
  if (typeof value.announcement==='string') out.announcement=value.announcement.slice(0,60);
  if (Array.isArray(value.posters)) {
    const posters=value.posters.filter(item=>item&&isImage(item.src)).slice(0,8).map((item,i)=>({
      id:typeof item.id==='string'?item.id:'poster-'+i,src:item.src,
      title:typeof item.title==='string'?item.title:'海报 '+(i+1),link:validLink(item.link)?item.link:'none'
    }));
    if (posters.length) out.posters=posters;
  }
  if (Array.isArray(value.sections)) {
    const ids=new Set(out.sections.map(item=>item.id));
    const sections=value.sections.filter(item=>item && ids.delete(item.id)).map(item=>({id:item.id,visible:item.visible!==false}));
    if (!ids.size && sections.some(item=>item.visible)) out.sections=sections;
  }
  for (const group of ['slots','banners']) {
    for (const key of Object.keys(out[group])) {
      const item=value[group] && value[group][key];
      if (!item || typeof item!=='object') continue;
      const dest=out[group][key];
      if (key==='stories') {
        if (STORY_LAYOUTS.some(option=>option.id===item.layout)) dest.layout=item.layout;
        if (STORY_TONES.some(option=>option.id===item.tone)) dest.tone=item.tone;
      }
      if (isImage(item.src)) dest.src=item.src;
      if (validLink(item.link)) dest.link=item.link;
      if (typeof item.visible==='boolean') dest.visible=item.visible;
      for (const k of ['title','caption','cta']) {
        // 旧图鉴的默认按钮沿用新名称，商家另填的文案或留空仍保留。
        if (key==='collection' && k==='cta' && item.cta==='翻开精选' &&
            dest.link==='collection' && dest.title==='蛋糕图鉴') continue;
        if (k in dest && typeof item[k]==='string') dest[k]=item[k];
      }
    }
  }
  out.slots.stories.visible=out.sections.find(s=>s.id==='stories').visible;
  return out;
}
function published(client) {
  try {
    if (client && client.getPublishedDecoration) return normalize(client.getPublishedDecoration());
    const state=client && client.getStorageSync && client.getStorageSync(STORAGE);
    return normalize(state && state.published);
  } catch (_) {return defaults();}
}
module.exports={defaults,normalize,posterCover,storyImage,published,navigate,CATEGORIES,LINKS,STORY_LAYOUTS,STORY_TONES,STORAGE,isImage,validLink};
