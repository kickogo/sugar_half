'use strict';

// 仅共享服务构建包含这个适配器。离线文件继续禁止联网。
const qr=require('../../miniprogram/utils/qrcode');

function pairingCode() {
  const dialog=document.createElement('dialog');
  dialog.className='desk-confirm desk-pair';
  dialog.innerHTML='<h2>手机扫码接单</h2><img alt="共享演示入口"><p></p><button class="desk-btn primary">关闭</button>';
  const matrix=qr(0,'M');
  matrix.addData(new URL('./mobile',location.href).href);
  matrix.make();
  dialog.querySelector('img').src=matrix.createDataURL(6,24);
  dialog.querySelector('p').textContent=location.hostname==='127.0.0.1'
    ? '当前仅限本机。连接手机时，请启动同一 Wi-Fi 共享演示。'
    : '请用同一 Wi-Fi 下的手机扫码。持有链接的人都能修改演示数据，请勿分享给他人。关闭电脑上的演示服务后，数据和链接同时失效。';
  dialog.querySelector('img').hidden=location.hostname==='127.0.0.1';
  document.body.appendChild(dialog);
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
}

function link(local) {
  let lastActivity, syncing=false, writing=false, notify;
  const pending=new Map();
  async function send(message) {
    const response=await fetch('./api',{
      method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(message),
      signal:AbortSignal.timeout(30000)
    }).catch(()=>{throw new Error('无法连接共享演示，请检查电脑上的服务');});
    const result=await response.json();
    if (!response.ok || result.error) {
      throw Object.assign(new Error(result.error||'请求失败，请刷新后重试'),{code:result.code});
    }
    return result;
  }
  async function sync(first=false) {
    if (syncing || writing || (!first && document.hidden)) return;
    syncing=true;
    try {
      const {state,activity}=await send({kind:'sync',revision:first?-1:local.revision()});
      if (writing) return;
      const changed=state && (first || state.revision>local.revision());
      if (changed) local.acceptSnapshot(state);
      const ordersChanged=lastActivity!==undefined && lastActivity!==activity;
      lastActivity=activity;
      document.body.classList.remove('desk-disconnected');
      if (!first && changed) notify('catalog');
      if (ordersChanged) notify('orders');
    } catch(error) {
      if (first) throw error;
      document.body.classList.add('desk-disconnected');
    } finally {syncing=false;}
  }
  async function write(payload) {
    if (writing) throw new Error('正在保存，请稍后再试');
    writing=true;
    try {
      const result=await send({...payload,revision:local.revision()});
      local.acceptSnapshot(result.state);
      pending.clear();
      return result.results;
    } finally {writing=false;}
  }
  return {...local,shared:true,pairingCode,
    async init(refresh) {
      notify=refresh;
      await sync(true);
      setInterval(sync,2500);
      window.addEventListener('focus',()=>sync());
    },
    stage:(id,data)=>pending.set(id,data),
    resolve:id=>pending.get(id)||local.resolve(id),
    request:(request,scene)=>send({kind:'mock',request,scene}),
    writeAttribute:job=>write({kind:'attribute',job}),
    savePairings:(config,expectedVersion)=>write({kind:'pairings',config,expectedVersion}),
    saveDecor:(value,publish)=>write({kind:'decor',value,publish}),
    mutate(jobs) {
      const rows=structuredClone(jobs);
      const expand=id=>pending.get(id)||id;
      for (const {product} of rows) {
        if (!product) continue;
        product.imageUrl=expand(product.imageUrl);
        product.detailImageUrls=product.detailImageUrls.map(expand);
      }
      return write({kind:'products',jobs:rows});
    }
  };
}
module.exports={link};
