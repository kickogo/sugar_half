'use strict';

const {CATEGORIES,scopes,cakeSpec,planBatch,groupSources,sizePreview}=require('../../miniprogram/utils/catalog-maintenance');

function openBatch(type,rows,store,saved) {
  const dialog=document.createElement('dialog');
  dialog.className='bulk-editor';
  dialog.innerHTML='<h2></h2><p class="bulk-names"></p><section class="bulk-fields"></section>'+
    '<p class="bulk-hint"></p><p class="bulk-preview"></p><p class="bulk-error" role="alert"></p>'+
    '<div><button class="desk-btn bulk-cancel">取消</button><button class="desk-btn primary bulk-submit">核对更改</button></div>';
  const $=s=>dialog.querySelector(s);
  $('h2').textContent={spec:'批量改规格',price:'统一起售价',category:'批量调整分类'}[type]+' · '+rows.length+' 件';
  $('.bulk-names').textContent=rows.map(r=>r.name).join('、');
  const fields=$('.bulk-fields');
  const products=[{name:'常用双层蛋糕（按首件起售价）',priceCents:rows[0].priceCents,specConfig:cakeSpec()},...store.products().filter(p=>!p.archived&&p.specConfig)];
  function addSelect(label,key,choices) {
    const el=document.createElement('label');
    el.textContent=label;
    const select=document.createElement('select');
    select.className='bulk-'+key;
    choices.forEach((item,index)=>select.add(new Option(item.name,item.id||String(index))));
    el.append(select);
    fields.append(el);
    return select;
  }
  let sources,source,scope,value,change,saveBusy=false;
  if (type==='spec') {
    scope=addSelect('修改范围','scope',scopes);
    source=addSelect('属性组或商品','source',[]);
    const preview=()=>{
      const info=scopes[scope.selectedIndex];
      $('.bulk-hint').textContent=info.hint;
      source.parentElement.hidden=info.id==='double';
      const config=sources[source.selectedIndex].specConfig;
      const text=[];
      if (['size','all'].includes(info.id)) text.push('尺寸　'+sizePreview(sources[source.selectedIndex]));
      if (['layers','all'].includes(info.id)) {
        text.push((config.filling2?'上层':'单层')+'　'+(config.filling||[]).join('、'));
        if (config.filling2) text.push('下层　'+config.filling2.join('、'));
      }
      $('.bulk-preview').textContent=text.join('\n');
    };
    source.onchange=preview;
    scope.onchange=()=>{
      sources=[products[0],...groupSources(store,scope.value),...products.slice(1)];
      source.replaceChildren(...sources.map((item,i)=>new Option(item.name,String(i))));
      preview();
    };
    scope.onchange();
  } else if (type==='category') {
    value=addSelect('目标分类','category',CATEGORIES);
  } else {
    fields.innerHTML='<label>新起售价（元）<input class="bulk-price" inputmode="decimal" placeholder="例如 268.00"></label>';
    value=$('input');
    $('.bulk-hint').textContent='各尺寸售价同步调整，保留原有价差。新起售价须高于加价购价格。';
  }
  const submit=$('.bulk-submit'),cancel=$('.bulk-cancel');
  function review(jobs) {
    change=jobs;
    fields.inert=Boolean(jobs);
    $('.bulk-error').textContent='';
    submit.textContent=jobs?'确认修改 '+jobs.length+' 件':'核对更改';
    cancel.textContent=jobs?'返回调整':'取消';
    $('.bulk-names').textContent=rows.filter(r=>!jobs||jobs.some(j=>j.goodsId===r.goodsId)).map(r=>r.name).join('、');
  }
  cancel.onclick=()=>change?review(null):dialog.close();
  submit.onclick=async()=>{
    if (saveBusy) return;
    try {
      if (!change) return review(planBatch(rows,{type,value:value?.value,scope:scope?.value,source:sources?.[source?.selectedIndex]?.specConfig,sourcePriceCents:sources?.[source?.selectedIndex]?.priceCents}));
      cancel.disabled=submit.disabled=saveBusy=true;
      await store.mutate(change);
      dialog.close();
      saved(change.length);
    } catch (error) {
      review(null);
      $('.bulk-error').textContent=error.message;
    } finally {cancel.disabled=submit.disabled=saveBusy=false;}
  };
  dialog.oncancel=e=>{if(saveBusy)e.preventDefault();};
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
module.exports={openBatch};
