// 浏览器页面与微信模拟层共用同一份离线包，所有服务只存在于当前页面内存中。
const $ = id => document.getElementById(id);
const frame = $('view');
const doc = frame.contentDocument;
const style = doc.head.appendChild(doc.createElement('style'));
const baseStyle = [
  'html,body{margin:0;width:100%;min-height:100%;font:16px/1.4 "PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}',
  '*{scrollbar-width:none;-webkit-tap-highlight-color:transparent}::-webkit-scrollbar{display:none}',
  'view,scroll-view,swiper,swiper-item,img{display:block}scroll-view{overflow-y:auto}text{white-space:pre-wrap}',
  'swiper{position:relative;overflow:hidden;touch-action:pan-y}swiper-item{width:100%;height:100%}swiper-item[hidden]{display:none}',
  'img[mode=aspectFill]{object-fit:cover}img[mode=aspectFit]{object-fit:contain}img[mode=widthFix]{height:auto}',
  'button,input,select{font:inherit;color:inherit}input{border:none;outline:none;min-width:0;background:transparent}input[role=switch]{width:22px;height:22px;accent-color:var(--shop-accent)}',
  '[role=button],button,select{cursor:pointer}button:disabled{cursor:default;opacity:.5}button{width:100%;box-sizing:border-box;line-height:2.5}button[size=mini]{width:auto;padding:0 12px;font-size:13px}',
  'select.picker{width:100%;font:inherit;color:inherit;background:#fff}img{object-fit:fill}',
  assets.css,
  'select.coupon-picker{background:#fffaf3;color:var(--shop-accent);padding:0 7px;border:1px solid var(--shop-line);border-radius:5px}',
  '.promotions>button{visibility:hidden}.promotions:hover>button,.promotions:focus-within>button{visibility:visible}.tier-swiper{cursor:grab;user-select:none}.tier-swiper>button{display:none}.tier-swiper swiper-item{transition:transform .28s ease;position:absolute;top:0;left:0}.tier-swiper:active{cursor:grabbing}.tier-swiper:active swiper-item{transition:none}',
  '.posters>button{visibility:hidden}.posters:focus-within>button,.posters:hover>button{visibility:visible}.posters swiper-item:not([hidden]){animation:showHero .45s ease-out}@keyframes showHero{from{opacity:.52}to{opacity:1}}',
  '@media(prefers-reduced-motion:reduce){.posters swiper-item:not([hidden]){animation:none}}',
  'swiper>button{position:absolute;top:50%;transform:translateY(-50%);width:32px;height:32px;padding:0;line-height:30px;border-radius:50%;color:white;background:#0006;font-size:24px}swiper>button:first-of-type{left:10px}swiper>button:last-of-type{right:10px}'
].join('\n');
const icons = {
 phone:'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2Zm4 17h2',
 down:'m6 9 6 6 6-6',back:'m15 5-7 7 7 7',
 reload:'M20 10a8.2 8.2 0 1 0-.4 5.6M20 4v6h-6',
 reset:'M3 10a9 9 0 1 1 1 7M3 4v6h6',
 sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
 check:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 12l3 3 5-6',
 empty:'M3 13 7 5h10l4 8v6H3zM3 13h5l1.5 2h5l1.5-2h5',
 alert:'M10 4a2.3 2.3 0 0 1 4 0l8 14q1 2-2 2H4q-3 0-2-2ZM12 9v4m0 3v.1',
 activity:'M2 12h5l3-9 4 18 3-9h5',trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
 shield:'M12 2 3 6v6q0 6 9 10 9-4 9-10V6ZM8.5 12l2.5 2.5 4.5-5',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4.5 2.6Q12 12 12 14m0 3h.1',
 'member-code':'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM21 14v4h-2v3m-5-1h2',
 pages:'M4 4h16v16H4zM9 4v16',index:'M3 10 12 3l9 7v10H15v-7H9v7H3z',
 goods:'M5 10h14a1 1 0 0 1 1 1v9H4v-9a1 1 0 0 1 1-1ZM2 20h20M4 14q2.7 4 5.3 0 2.7 4 5.4 0 2.6 4 5.3 0M12 10V7M12 4V3',
 scores:'M3 9h18v4H3zM5 13v8h14v-8M12 9v12M12 9C5 9 4 3 8 3q3 0 4 6c7 0 8-6 4-6q-3 0-4 6',
 cart:'M2 4h3l3 12h11l2-9H6M9 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0M19 20a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
 my:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0',
 orders:'M8 5H5v16h14V5h-3M9 3h6v4H9zM9 12h6m-6 4h5',
 addresses:'M20 10q0 5-8 12-8-7-8-12a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 profile:'M3 5h18v14H3zM11 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM6 16q3-4 6 0m3-6h3m-3 4h2',
 'order-notice':'M6 3h9l4 4v14H5V3ZM14 3v5h5M9 12h6m-6 4h4',
 'business-licenses':'M5 3h14v14h-3m-8 0H5ZM9 7h6M15 14a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm-5 3v5l2-1.5 2 1.5v-5',
 'account-settings':'M4 11h16v10H4zM7 11V8a5 5 0 0 1 10 0v3m-5 4v2'
};
function addIcon(node,name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(key,value);
  const p = document.createElementNS(svg.namespaceURI,'path');
  p.setAttribute('d',icons[name]);
  svg.append(p); node.append(svg);
}
function element(tag, parent, text) {
  const el=document.createElement(tag);
  if (text !== undefined) el.textContent=text;
  parent.append(el);
  return el;
}
for (const item of document.querySelectorAll('[data-icon]')) addIcon(item,item.dataset.icon);

Object.assign(icons,{gifts:icons.scores,stories:icons['order-notice'],stores:icons.index,'member-center':icons.my,collection:icons.goods});
const labels = { index:'首页',goods:'点单','member-code':'会员码',cart:'购物车',my:'我的',orders:'订单中心',scores:'积分商城','member-center':'会员权益',gifts:'礼品卡与福利',stories:'品牌资讯',stores:'选择门店',collection:'蛋糕图鉴',addresses:'收货地址',profile:'个人信息','order-notice':'下单须知','business-licenses':'经营证照','account-settings':'账号设置' };
$('tabs').style.setProperty('--tab-color',assets.tabColor);
$('tabs').style.setProperty('--tab-active',assets.selectedColor);
const logoNode=document.querySelector('.brand');
logoNode.querySelector('svg').remove();
const brandImg=document.createElement('img');
brandImg.src=assets.images['/image/brand/logo.png'];
brandImg.alt='甜讯 ToSweet';
logoNode.querySelector('strong').replaceWith(brandImg);
const tabNames = assets.tabs.map(t=>t.pagePath.split('/')[1]);
const parents = { 'order-detail':'orders','address-edit':'addresses','goods-detail':'goods', checkout:'cart' };
const panelButtons = document.querySelectorAll('[data-panel]');
function panel(name) {
  for (const button of panelButtons) {
    const active=button.dataset.panel===name;
    $(button.dataset.panel).classList.toggle('visible',active);
    button.setAttribute('aria-pressed',active);
  }
}
for (const b of panelButtons) b.onclick=()=>panel(b.getAttribute('aria-pressed')==='true' ? null : b.dataset.panel);
$('canvas').addEventListener('click',()=>panel(null));
for (const [title,group] of [['主要页面', tabNames], ['更多页面',Object.keys(labels).filter(k=>!tabNames.includes(k))]]) {
  element('h3',$('navigation'),title);
  for (const id of group) {
    const btn=element('button',$('navigation'));
    btn.dataset.page=id;
    addIcon(element('i',btn),id);
    element('span',btn,labels[id]);
    btn.onclick=()=>{panel(null);go(id,{},'root');};
  }
}
for (const name of tabNames) {
  const btn=element('button',$('tabs'));
  btn.dataset.page=name;
  element('img',btn).alt='';
  element('span',btn,assets.tabs[tabNames.indexOf(name)].text);
  btn.onclick=()=>go(name,{},'root');
}
function updateTabBadge(index,text) {
  const button=$('tabs').children[index];
  if(!button) return;
  if(text) button.dataset.badge=text;
  else delete button.dataset.badge;
}
function fit() {
  const [width,height]=$('device').value.split(',').map(Number);
  $('phone').style.width=width+22+'px';
  $('phone').style.height=height+22+'px';
  const scale=Math.min(1,($('canvas').offsetWidth-36)/(width+22),($('canvas').offsetHeight-44)/(height+22));
  $('phone').style.setProperty('--scale',Math.max(0.22,scale));
}
$('device').onchange=fit;
new ResizeObserver(fit).observe($('canvas'));
fit();
function time(){return new Date().toTimeString().slice(0,8);}
function tick(){$('clock').textContent=time().slice(0,5);}
tick();setInterval(tick,15000);

let toastTimer, loading = false;
function toast(title,duration=1900) {
  loading = duration === 0;
  clearTimeout(toastTimer);
  $('toast').textContent=title;
  $('toast').hidden=!title;
  if (duration) toastTimer=setTimeout(()=>$('toast').hidden=true,duration);
}
function modal({title,content,success,showCancel=true,confirmText,cancelText,editable=false,placeholderText}) {
  const d=$('dialog');
  d.querySelector('h3').textContent=title||'提示';
  d.querySelector('p').textContent=content||'';
  const input=$('modal-input');
  input.hidden=!editable;
  input.value='';
  input.placeholder=placeholderText||'';
  $('cancel').textContent=cancelText||'取消';
  $('cancel').hidden=!showCancel;
  $('confirm').textContent=confirmText||'确定';
  $('cancel').onclick=()=>d.close('cancel');
  $('confirm').onclick=()=>d.close('yes');
  d.returnValue='';
  d.onclose=()=>{
    const result={confirm:d.returnValue==='yes',cancel:d.returnValue!=='yes'};
    if(editable) result.content=input.value;
    success?.(result);
  };
  d.showModal();
}
$('help').onclick=()=>modal({title:'使用说明',content:'从首页选自提或配送，进入点单页。点底栏「购物车」查看商品并结算。在「我的」中点「订单中心」查询订单和售后。积分商城可从首页或「我的」进入。会员码每 30 秒刷新，仅供预览。\n\n首页点「礼品卡」可试用模拟卡号 620260000001，密码 886622，余额 100 元。优惠码 SWEET5 与下午茶券共用名额，请勿填写真实卡密。\n\n切换数据场景会刷新当前页。空数据与加载失败不会覆盖正常场景中的订单。接口记录可展开查看操作和耗时。\n\n使用示例资料即可。重置数据或重新打开文件会清除本次修改。微信登录、客服与真实支付需在微信中验证。',showCancel:false});

const license = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="380"><rect width="640" height="380" fill="#f3e5d4"/><text x="320" y="198" font-size="34" text-anchor="middle" fill="#761f26">经营证照 · 模拟示例</text></svg>');
function imageUrl(value) {
  if (typeof value === 'string' && /^data:image\/gif;base64,R0lGOD[0-9A-Za-z+/=]+$/.test(value)) return value;
  if (value==='cloud://preview/license') return license;
  return typeof value==='string' ? assets.images[value.startsWith('/') ? value : '/'+value]||'' : '';
}
let scene='normal', historyStack=[], storage=new Map(), session=0, mock;
const current=()=>historyStack.at(-1);
// 只共享不依赖 wx 的跨页状态，重置时丢弃。其他模块仍使用当前页面的微信模拟层。
const sessionPaths = new Set(['miniprogram/pages/stories/journal.js', 'miniprogram/pages/goods/catalog-intent.js', 'miniprogram/utils/cart-activity.js']);
let sessionModules = new Map();
function modules(wx, Page) {
  const pageModules=new Map();
  function load(id) {
    const cache = sessionPaths.has(id) ? sessionModules : pageModules;
    if(cache.has(id)) return cache.get(id).exports;
    const module={exports:{}};
    cache.set(id,module);
    factories[id](module,module.exports,load,Page,wx);
    return module.exports;
  }
  return load;
}
const shared = modules();
const {createMock}=shared('preview/mock/index.js');
const {render}=shared('preview/render.js');
const productImage=shared('miniprogram/utils/product-image.wxs');
function clearLog(){
  $('log').replaceChildren();
  $('count').textContent='0';
  element('p',$('log'),'暂无接口记录').className='empty-log';
}
$('clear').onclick=clearLog;
function record(api,action,name) {
  const log=$('log');
  log.querySelector('.empty-log')?.remove();
  const row=document.createElement('details');
  row.className='record'; row.dataset.state='wait';
  const summary=element('summary',row);
  const top=element('strong',summary,api);
  addIcon(element('i',top),'down');
  const sub=element('span',summary);
  const state=element('b',sub,'请求中');
  const elapsed=element('span',sub);
  element('time',sub,time());
  const info=element('p',row,pages[name].title+' · '+(action||'查询')+' · 本地模拟');
  log.prepend(row);
  if(log.children.length>60) log.lastChild.remove();
  $('count').textContent=log.children.length;
  const started=performance.now();
  return ok=>{
    state.textContent=ok?'成功':'失败';
    row.dataset.state=ok?'ok':'error';
    elapsed.textContent=Math.round(performance.now()-started)+' ms';
    if(!ok) info.textContent+=' · 未请求线上服务';
  };
}

function simulatedWx(entry) {
  const sent = session;
  const sessionStorageMap = storage;
  const active=()=>current()===entry;
  const done=(opts,result={})=>{opts?.success?.(result);opts?.complete?.(result);};
  const notAvailable=()=>toast('此功能需在微信中体验');
  const navigate=kind=>opts=>{
    if(!active()) return;
    const [route,params]=opts.url.replace(/^\//,'').split('?');
    const name=route.split('/')[1];
    if(!pages[name] || pages[name].route!==route || tabNames.includes(name)!==(kind==='root')) {opts.fail?.();return;}
    const options=Object.fromEntries(new URLSearchParams(params));
    const dest=go(name,options,kind);
    done(opts,{eventChannel:dest.channel});
  };
  return {
    cloud:{
      callFunction(request) {
        if (sent !== session) return Promise.reject(new Error('已切换预览'));
        const finish=record(request.name,request.data?.action,entry.name);
        const copy=structuredClone(request);
        return new Promise((resolve,reject)=>setTimeout(()=>{
          try {
            if(sent!==session) throw new Error('已切换预览');
            const result=mock(copy,scene);
            finish(result.result.success);
            resolve(result);
          } catch(error){finish(false);reject(error);}
        },Number($('latency').value)));
      },
      getTempFileURL(opts){done(opts,{fileList:opts.fileList.map(fileID=>({fileID,status:0,tempFileURL:fileID}))});},
      uploadFile(opts){opts.fail?.({errMsg:'仅支持本地预览'});}
    },
    navigateTo:navigate('push'),redirectTo:navigate('replace'),switchTab:navigate('root'),
    setTabBarBadge({index,text}){if(active()) updateTabBadge(index,text);},
    removeTabBarBadge({index}){if(active()) updateTabBadge(index,'');},
    pageScrollTo({scrollTop}){if(active()) frame.contentWindow.scrollTo(0,scrollTop);},
    navigateBack(opts){if(active()){back(); done(opts);}},
    setNavigationBarTitle({title}){if(active()){entry.title=title;$('title').textContent=title;}},
    showToast({title,duration}){if(active()) toast(title,duration);},
    showModal(options){if(active())modal(options);},
    showLoading({title}){if(active())toast(title,0);},
    hideLoading(){if(active() && loading)toast('');},
    getStorageSync:key=>sessionStorageMap.get(key),
    setStorageSync(key,value){sessionStorageMap.set(key,value);},
    removeStorage(opts){sessionStorageMap.delete(opts.key);done(opts);},
    canIUse:key=>key==='chooseAddress',
    chooseAddress(opts){done(opts,{userName:'小甜',telNumber:'13800000001',provinceName:'江苏省',cityName:'苏州市',countyName:'吴中区',streetName:'木渎镇',detailInfoNew:'示例小区 1 栋 101 室',detailInfo:'示例小区 1 栋 101 室'});},
    getSetting(opts){done(opts,{authSetting:{'scope.userInfo':true}});},
    openSetting:notAvailable,openPrivacyContract:notAvailable,makePhoneCall:notAvailable,
    enableAlertBeforeUnload(){}, disableAlertBeforeUnload(){},
    previewImage(){modal({title:'模拟证照',content:'此处仅展示示例，不包含真实经营证照。',showCancel:false});}
  };
}

function renderPage(entry) {
  if(current() !== entry) return;
  render({root:doc.body,template:pages[entry.name].template,page:entry.page,imageUrl,productImage,wx:entry.wx});
}
function createChannel() {
  const listeners=new Map();
  return {on(key,handler){listeners.set(key,handler);}, emit(key,data){listeners.get(key)?.(data);}};
}
function mount(name,options,channel=createChannel()) {
  const entry={name,options,channel,scroll:0};
  entry.wx=simulatedWx(entry);
  let definition;
  modules(entry.wx,value=>{definition=value;})(pages[name].id);
  let scheduled=false;
  entry.page={...definition, data:structuredClone(definition.data), getOpenerEventChannel:()=>channel,
    setData(patch,callback) {
      for(const [path,value] of Object.entries(patch)) {
        const parts=path.replace(/\[(\d+)\]/g,'.$1').split('.');
        if(parts.some(k=>['__proto__','constructor','prototype'].includes(k))) continue;
        let obj=this.data;
        for(const part of parts.slice(0,-1)) obj=obj[part]??={};
        obj[parts.at(-1)]=value;
      }
      if(current()===entry && !scheduled){
        scheduled=true;
        queueMicrotask(()=>{scheduled=false;renderPage(entry);});
      }
      if(callback)queueMicrotask(()=>{if(current()===entry)callback.call(this);});
    }
  };
  return entry;
}
function show(entry,first) {
  toast('');
  const {name,page}=entry,tab=tabNames.includes(name);
  $('back').hidden=tab;
  $('return-home').hidden=tab;
  $('title').textContent=entry.title||pages[name].title;
  $('phone').classList.toggle('light-nav',pages[name].whiteNav);
  $('phone').style.setProperty('--bar-color',pages[name].barColor);
  $('tabs').hidden=!tab;
  document.querySelectorAll('[data-page]').forEach(button=>{
    const id=button.dataset.page;
    const nav=button.parentElement===$('navigation');
    button.setAttribute('aria-current',id===(nav?(parents[name]||name):name));
    if(!nav){
      const config=assets.tabs[tabNames.indexOf(id)];
      button.querySelector('img').src=imageUrl(id===name?config.selectedIconPath:config.iconPath);
    }
  });
  style.textContent=baseStyle+'\n'+pages[name].css;
  if(first) page.onLoad?.(entry.options);
  page.onShow?.();
  renderPage(entry);
  frame.contentWindow.scrollTo(0,entry.scroll);
}
function go(name,options={},kind='push',channel) {
  const old=current();
  if(old){old.scroll=frame.contentWindow.scrollY;old.page.onHide?.();}
  if(kind==='root')while(historyStack.length)historyStack.pop().page.onUnload?.();
  else if(kind==='replace')historyStack.pop()?.page.onUnload?.();
  const entry=mount(name,options,channel);
  historyStack.push(entry);
  show(entry,true);
  return entry;
}
function back(){
  if(historyStack.length<2)return go('index',{},'root');
  const previous=historyStack.pop();
  previous.page.onHide?.();
  previous.page.onUnload?.();
  show(current(),false);
}
function reload(){
  // 仅刷新当前页面，保留上一级注册的地址选择回调。
  const {name,options,channel}=current();
  go(name,options,'replace',channel);
}
function reset(){
  session++;
  storage=new Map();
  sessionModules=new Map();
  updateTabBadge(tabNames.indexOf('cart'),'');
  mock=createMock({goods:structuredClone(assets.goods),scores:structuredClone(assets.scores),offers:structuredClone(assets.offers)});
  scene='normal';
  clearLog();
  markScene();
  $('latency').value=300;
  updateLatency();
  go('index',{},'root');
}
function updateLatency(){
  const value=$('latency').value;
  $('duration').textContent=value+' ms';
  $('latency').style.setProperty('--fill',value/20+'%');
}
const scenarios=document.querySelectorAll('[data-scene]');
function markScene(){
  for(const btn of scenarios)btn.setAttribute('aria-pressed',btn.dataset.scene===scene);
}
for(const btn of scenarios)btn.onclick=()=>{
  const next=btn.dataset.scene;panel(null);
  if(scene===next)return;
  updateTabBadge(tabNames.indexOf('cart'),'');
  session++; scene=next; markScene(); toast('');
  const name=current().name;
  // 详情与确认页依赖上级已选记录。切换场景后从相应列表重新进入。
  go(parents[name]||name,{},'root');
  if(name==='index' && scene!=='normal')toast(scene==='empty'?'购物车已模拟为空':'已模拟购物车加载失败');
};
$('back').onclick=back;
$('return-home').onclick=()=>go('index',{},'root');
$('reset').onclick=()=>modal({title:'重置模拟数据？',content:'本次预览的购物车、订单、地址和积分将恢复初始状态。',confirmText:'重置',success:r=>{if(r.confirm){reset();panel(null);toast('已重置模拟数据');}}});
$('reload').onclick=$('mobile-reload').onclick=reload;
$('latency').oninput=updateLatency;
frame.contentWindow.addEventListener('scroll',()=>{
  const root=doc.scrollingElement;
  if(root.scrollHeight>root.clientHeight && root.scrollTop+root.clientHeight>=root.scrollHeight-35)current()?.page.onReachBottom?.();
});
reset();
