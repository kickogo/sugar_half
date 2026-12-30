'use strict';

const {CATEGORIES,cakeSpec,summary,BATCH_LIMIT}=require('../../miniprogram/utils/catalog-maintenance');
const {openBatch}=require('./batch');
const {mountDecor}=require('./decor');
const {mountPairings}=require('./pairings');
const {openImport}=require('./import');
const {openEditor}=require('./editor');
const icons={
  box:'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10M7 5l9 5',
  cart:'M2 3h3l3 12h11l2-9H6M9 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0M20 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  decor:'M4 3h14v6H4zM18 6h3v7h-9v3M10 16h4v6h-4z',
  chart:'M3 3v18h18M8 16V9M13 16V4M18 16v-5',
  user:'M15 21v-2a6 6 0 0 0-12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4q6 3 0 7M18 14q4 1 4 7',
  shop:'M4 11v10h16V11M2 10l2-7h16l2 7Q20 15 15 10Q12 15 9 10Q4 15 2 10M9 21v-5h6v5',
  phone:'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2M11 18h2',
  trash:'M4 6h16M10 2h4M6 6l1 15h10l1-15M10 10v7M14 10v7',
  upload:'M12 16V3M7 8l5-5 5 5M3 14v6h18v-6',
  plus:'M4 12h16M12 4v16',search:'M18 10A8 8 0 1 1 2 10a8 8 0 1 1 16 0m-2 6 5 5',
  arrow:'M4 12h16m-6-6 6 6-6 6'
};
function icon(key) {
  return '<svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[key]+'"/></svg>';
}
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const route=(row,action)=>({action,goodsId:row.goodsId,expectedVersion:row.version});

function createDesktop(store,image,showMobile) {
  const root=document.createElement('div');
  root.id='desktop';
  root.hidden=true;
  document.body.appendChild(root);
  const $=s=>root.querySelector(s);
  const names={catalog:'商品管理',pairings:'购物车推荐管理','staff-workbench':'手机接单',decor:'门店装修',trash:'回收站','business-insights':'经营数据','marketing-management':'会员营销','product-management':'手机商品管理',index:'顾客首页'};
  const navigation=(id,key)=>'<button data-desk="'+id+'">'+icon(key)+names[id]+'</button>';
  root.innerHTML='<div class="desk-nav"><img class="desk-logo" alt="甜讯 ToSweet"><div class="desk-nav-inner">'+
    '<div class="desk-caption">店铺运营</div>'+navigation('catalog','box')+'<div class="desk-rail"></div>'+navigation('pairings','cart')+navigation('decor','decor')+navigation('trash','trash')+
    '<div class="desk-caption">手机工作台</div>'+navigation('staff-workbench','shop')+navigation('business-insights','chart')+navigation('marketing-management','user')+navigation('product-management','phone')+
    '</div><button class="desk-store" data-desk="index">'+icon('shop')+'<span>木渎花样城店<small>查看顾客首页</small></span>'+icon('arrow')+'</button></div>'+
    '<div class="desk-body"><div class="desk-top"><div>商家后台　 /　<b class="desk-where"></b></div><div class="desk-mode"></div><span class="desk-avatar">甜</span>超级管理员</div>'+
    '<div class="desk-space"><div class="desk-head"><h1></h1><div class="desk-actions"></div></div><div class="desk-content"></div></div></div>'+
    '<div class="desk-message" role="status" hidden></div>';
  $('.desk-logo').src=image('/image/brand/logo.png');
  if (store.shared) {
    const pair=document.createElement('button');
    pair.className='desk-pair-link';
    pair.textContent='手机扫码';
    pair.onclick=store.pairingCode;
    $('.desk-avatar').before(pair);
  }
  let decorVersion, pairings;
  let mode='catalog',query='',category='',filter='all',sort='default',page=1,selected=new Set(),visible=[],timer;
  const categories=CATEGORIES;
  window.addEventListener('beforeunload',event=>{
    if (!root.hidden && ($('.decor-status[data-edited]') || pairings?.dirty())) {
      event.preventDefault();
      event.returnValue=true;
    }
  });
  const perPage=10;
  function toast(text) {
    const el=$('.desk-message');
    clearTimeout(timer);
    el.textContent=text;el.hidden=false;
    timer=setTimeout(()=>{el.hidden=true;},3200);
  }
  function preview(name) {
    root.hidden=true;
    document.body.classList.remove('in-desktop');
    showMobile(name);
  }
  const api={
    attributeGroups:store.attributeGroups,writeAttribute:store.writeAttribute,
    products:store.products,categories:store.categories,decoration:store.decoration,
    async saveDecor(value,publish) {
      if (decorVersion!==store.decorationRevision()) throw new Error('其他设备已保存装修。请重新进入门店装修核对内容。');
      await store.saveDecor(value,publish);
      decorVersion=store.decorationRevision();
    },
    readImage:store.readImage,image,toast,preview,
    async importProducts(rows) {
      if (!Array.isArray(rows)||!rows.length||rows.length>50) throw new Error('每次可导入 1 至 50 件商品');
      await store.mutate(rows.map(({name,priceCents,imageUrl,category,desc})=>({action:'create',product:{
        name,priceCents,category,desc:desc||'',imageUrl,detailImageUrls:[],addonEnabled:false,
        addonPriceCents:null,isRecommend:false,specConfig:cakeSpec()
      }})));
      open('catalog','off');return rows.length;
    },
    async saveProduct(row,product) {
      await store.mutate([{...(row ? route(row,'update') : {action:'create'}),product}]);
      if (row) draw();
      else open('catalog','off');
      toast(row?'商品已保存':'已新增商品，可在已下架列表中上架');
    }
  };
  function batch(action,items) {
    const labels={archive:'移入回收站',restore:'恢复商品',on:'上架',off:'下架'};
    const targets=items.filter(row=>action==='on'?row.status!==1:action==='off'?row.status!==0:true);
    if (!targets.length) return toast('请选择需要修改的商品');
    const title=targets.length===1?'「'+targets[0].name+'」':targets.length+' 件商品';
    const info=action==='archive'?'商品将同时下架，历史订单保留。可在回收站恢复。':action==='restore'?'恢复后默认为下架状态。':'手机端的可售商品会同步更新。';
    const dialog=document.createElement('dialog');
    dialog.className='desk-confirm';
    dialog.innerHTML='<h2>确认'+labels[action]+'？</h2><p>'+esc(title)+'</p><p>'+info+'</p><div><button class="desk-btn">取消</button><button class="desk-btn primary">'+labels[action]+'</button></div>';
    document.body.appendChild(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.querySelector('button').onclick=()=>dialog.close();
    dialog.querySelector('.primary').onclick=async event=>{
      event.currentTarget.disabled=true;
      try {
        await store.mutate(targets.map(row=>action==='on'||action==='off' ?
          {...route(row,'setStatus'),status:action==='on'?1:0}:route(row,action)));
        toast('已'+labels[action]+'，共 '+targets.length+' 件');
      } catch(e){toast(e.message);}
      dialog.close();selected.clear();draw();
    };
    dialog.showModal();
  }
  function draw() {
    const trash=mode==='trash';
    const rows=store.products().filter(item=>!!item.archived===trash);
    $('.desk-rail').hidden=mode!=='catalog';
    $('.desk-rail').innerHTML=[{id:'',name:'全部分类'},...categories].map(c=>'<button data-category="'+c.id+
      '" aria-pressed="'+(c.id===category)+'">'+c.name+'<small>'+rows.filter(r=>!c.id||r.category===c.id).length+'</small></button>').join('');
    $('.desk-category').value=category;
    const matches=rows.filter(r=>(filter==='all'||r.status===(filter==='on'?1:0))&&(!category||category===r.category)&&
      [r.name,r.desc,r.goodsId].some(v=>String(v||'').toLowerCase().includes(query.trim().toLowerCase())));
    if (sort==='sold') matches.sort((a,b)=>(b.buyCount||0)-(a.buyCount||0));
    if (sort==='price') matches.sort((a,b)=>a.priceCents-b.priceCents);
    if (sort==='latest'||filter==='off') {
      if (sort==='latest'||sort==='default') matches.sort((a,b)=>b.updatedAt-a.updatedAt);
    }
    const count=Math.max(1,Math.ceil(matches.length/perPage));
    page=Math.min(page,count);
    visible=matches.slice((page-1)*perPage,page*perPage);
    const list=visible.map((r,i)=>{
      const tag=categories.find(c=>c.id===r.category)?.name||r.category;
      return '<tr data-row="'+i+'"><td><input type="checkbox" class="desk-select" aria-label="选择'+esc(r.name)+'" '+(selected.has(r.goodsId)?'checked':'')+'></td>'+
        '<td><div class="desk-product"><img alt="" src="'+esc(image(r.imageUrl))+'"><span><b>'+esc(r.name)+'</b><small>'+esc(summary(r.specConfig))+'</small></span></div></td>'+
        '<td>'+esc(tag)+'</td><td class="desk-price">¥'+(r.priceCents/100).toFixed(2)+'</td><td>'+(Number(r.buyCount)||0)+'</td>'+
        '<td><span class="desk-status '+(r.status===1?'live':'')+'">'+(r.status===1?'已上架':'已下架')+'</span></td><td><div class="desk-row-actions">'+
        (trash?'<button data-op="restore">恢复商品</button>':'<button data-op="spec">规格</button><button data-op="edit">编辑</button><button data-op="copy">复制</button><button data-op="'+(r.status===1?'off':'on')+'">'+(r.status===1?'下架':'上架')+'</button><button data-op="archive" title="移入回收站" aria-label="移入回收站">'+icon('trash')+'</button>')+
        '</div></td></tr>';
    }).join('');
    const tab=(key,label,n)=>'<button data-filter="'+key+'" class="'+(filter===key?'picked':'')+'">'+label+'<span>'+n+'</span></button>';
    const online=rows.filter(row=>row.status===1).length;
    $('.desk-tabs').innerHTML=tab('all',trash?'已删除':'全部商品',rows.length)+(trash?'':tab('on','已上架',online)+tab('off','已下架',rows.length-online));
    $('.desk-list').innerHTML='<table><thead><tr><th><input type="checkbox" aria-label="选择本页" class="desk-all"></th><th>商品信息</th><th>分类</th><th>售价</th><th>销量</th><th>状态</th><th>操作</th></tr></thead><tbody>'+list+'</tbody></table>'+
      (list?'':'<div class="desk-empty">'+(trash&&!rows.length?'回收站为空':'没有符合条件的商品，请尝试其他关键词或分类')+'</div>');
    const all=$('.desk-all');
    all.disabled=!visible.length;
    all.checked=!!visible.length && visible.every(row=>selected.has(row.goodsId));
    all.indeterminate=!all.checked&&visible.some(row=>selected.has(row.goodsId));
    $('.desk-batch').innerHTML=selected.size ? '已选 '+selected.size+' 件'+(trash?'<button data-batch="restore">批量恢复</button>':
      '<button data-batch="spec">批量改规格</button><button data-batch="category">调整分类</button><button data-batch="price">统一改价</button><button data-batch="on">批量上架</button><button data-batch="off">批量下架</button><button data-batch="archive">移入回收站</button>'):'';
    $('.desk-foot').innerHTML='共 '+matches.length+' 件商品<span></span><button data-step="-1" '+(page===1?'disabled':'')+'>上一页</button>'+page+' / '+count+'<button data-step="1" '+(page===count?'disabled':'')+'>下一页</button>';
  }
  function open(next=mode,initialFilter='all') {
    pairings=null;
    if (!['catalog','pairings','decor','trash'].includes(next)) return preview(next);
    mode=next;filter=initialFilter;query=category='';sort='default';page=1;selected.clear();
    document.body.classList.add('in-desktop');
    root.hidden=false;
    const localMode=mode==='pairings'?'本机模拟 · 保存后生效':'本机模拟 · 自动保存';
    $('.desk-mode').textContent=store.shared?'共享演示 · 仅限虚构数据':store.persistent()?localMode:'临时模拟 · 刷新后清除';
    $('.desk-body').scrollTop=0;
    $('h1').textContent=$('.desk-where').textContent=names[mode];
    root.querySelectorAll('[data-desk]').forEach(el=>el.classList.toggle('active',el.dataset.desk===mode));
    $('.desk-actions').innerHTML=mode==='catalog'?
      '<button class="desk-btn desk-import">'+icon('upload')+'批量上传</button><button class="desk-btn primary desk-new">'+icon('plus')+'新增商品</button>':'';
    $('.desk-rail').hidden=mode!=='catalog';
    const content=$('.desk-content');content.replaceChildren();
    if (mode==='pairings') {
      pairings=mountPairings(content,$('.desk-actions'),{store,image,toast,preview});
      return;
    }
    if (mode==='decor') {
      decorVersion=store.decorationRevision();
      return mountDecor(content,api);
    }
    content.innerHTML='<div class="desk-panel"><div class="desk-filters"><div class="desk-tabs"></div><div class="desk-controls"><label>'+icon('search')+
      '<input class="desk-search" placeholder="搜索商品名称或描述" type="search"></label><select class="desk-category" aria-label="商品分类"><option value="">全部分类</option>'+
      categories.map(c=>'<option value="'+c.id+'">'+c.name+'</option>').join('')+
      '</select><select class="desk-sort" aria-label="商品排序"><option value="default">默认排序</option><option value="latest">最近更新</option><option value="sold">销量从高到低</option><option value="price">价格从低到高</option></select></div></div>'+
      '<div class="desk-batch"></div><div class="desk-list"></div><div class="desk-foot"></div></div>';
    function refresh(){page=1;selected.clear();draw();}
    $('.desk-search').oninput=e=>{query=e.target.value;refresh();};
    $('.desk-category').onchange=e=>{category=e.target.value;refresh();};
    $('.desk-sort').onchange=e=>{sort=e.target.value;refresh();};
    draw();
  }
  root.onclick=e=>{
    const el=e.target.closest('button,input');
    if (!el) return;
    const {desk,op,batch:group,filter:key,step}=el.dataset;
    if (desk) {
      if (desk===mode) return;
      if (pairings && !pairings.canLeave()) return;
      if ($('.decor-status[data-edited]') && !window.confirm('装修有未保存的更改，确认放弃并离开吗？')) return;
      return open(desk);
    }
    if (mode==='decor' || mode==='pairings') return;
    if (el.dataset.category!==undefined) {
      category=el.dataset.category;
      selected.clear();page=1;return draw();
    }
    if (el.matches('.desk-new')) return openEditor(api,null,{category});
    if (el.matches('.desk-import')) return openImport(api);
    if (key) {filter=key;page=1;selected.clear();return draw();}
    if (step) {page+=Number(step);return draw();}
    const row=visible[Number(el.closest('tr')?.dataset.row)];
    if (el.matches('.desk-select,.desk-all')) {
      if (el.checked && selected.size+(row?[row]:visible).filter(r=>!selected.has(r.goodsId)).length>BATCH_LIMIT) {
        toast('每批最多 50 件，请先处理当前选择');return draw();
      }
      (row?[row]:visible).forEach(r=>el.checked?selected.add(r.goodsId):selected.delete(r.goodsId));return draw();
    }
    if (op==='edit'||op==='copy'||op==='spec') return openEditor(api,row,{copy:op==='copy',tab:op==='spec'?'spec':'info'});
    if (op) return batch(op,[row]);
    if (group) {
      const rows=store.products().filter(r=>selected.has(r.goodsId));
      if (['category','price','spec'].includes(group)) {
        return openBatch(group,rows,store, count=>{
          selected.clear();draw();toast('已更新 '+count+' 件商品');
        });
      }
      return batch(group,rows);
    }
  };
  return {open,refresh(){
    if(root.hidden) return;
    if (pairings) return pairings.refresh();
    if (mode!=='decor') {selected.clear();draw();return;}
    if (decorVersion!==store.decorationRevision()) {
      if ($('.decor-status[data-edited]')) toast('其他设备更新了装修，当前编辑内容已保留，请核对后重新进入');
      else open('decor');
    }
  }};
}
module.exports={createDesktop};
