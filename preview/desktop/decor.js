'use strict';

const {membership} = require('../../miniprogram/utils/tiers');
const {defaults, normalize, posterCover, storyImage, CATEGORIES, LINKS, STORY_LAYOUTS, STORY_TONES} = require('../../miniprogram/utils/decoration');
const {previewStore} = require('../mock/member');
const servicesMenu = require('../../miniprogram/pages/my/services-menu');

const PAGES = {index:'首页', goods:'点单页', my:'我的'};
const TITLES = {
  stories:'品牌资讯', collection:'蛋糕图鉴', rewards:'会员福利',
  myCollection:'蛋糕图鉴', myStories:'品牌手记', myRewards:'领券中心'
};
const MY_CARDS = ['myCollection','myStories','myRewards'];

const SECTIONS = {
  fulfillment: '到店自提与同城配送', benefits: '礼品卡、领券与积分商城',
  contact: '企业团购与定制', stories: '品牌资讯', store: '店铺信息与快捷链接'
};
const COLORS = [
  ['#761f26', '樱桃红'], ['#b24d69', '莓果粉'], ['#8b5935', '焦糖棕'],
  ['#386354', '松针绿'], ['#495d85', '雾霾蓝'], ['#72527e', '香芋紫']
];
const MAX_POSTERS = 8;
const LIGHT_LOGO = '/image/brand/logo-light.png';

function node(parent, cls, label, tag = 'div') {
  const element = document.createElement(tag);
  element.className = 'decor-' + cls;
  if (label != null) element.textContent = label;
  parent.appendChild(element);
  return element;
}

function button(parent, cls, label, action, hint) {
  const el = node(parent,cls,label,'button');
  el.type = 'button';
  if (hint) {
    el.title = hint;
    el.setAttribute('aria-label',hint);
  }
  el.onclick = action;
  return el;
}

function field(parent, cls, label, value, change, type = 'text') {
  const input = node(parent,cls,null,'input');
  input.type = type;
  input.setAttribute('aria-label',label);
  input.value = value;
  input.oninput = () => change(input.value);
  return input;
}

function heading(parent, label, hint) {
  const line = node(parent,'heading');
  const caption = node(line,'caption');
  node(caption,'title',label);
  if (hint) node(caption,'note',hint);
  return line;
}

function modal(root, title, message) {
  const dialog = node(root,'dialog',null,'dialog');
  node(dialog,'title',title);
  node(dialog,'note',message);
  dialog.setAttribute('aria-label',title);
  dialog.onclose = () => dialog.remove();
  return dialog;
}

function homePreview(scroll, value, index, image, select, editStory, showWechat) {
  const poster = value.posters[index];
  const head = node(scroll,'phone-head');
  const cover = posterCover(poster);
  if (cover) head.dataset.cover = cover;
  image(head,'pin','/image/controls/pin.png','选择门店');
  image(head,'phone-logo',value.logo,'店铺标志');
  const hero = node(scroll,'hero');
  image(hero,'hero-photo',poster.src,poster.title);
  if (cover) node(hero,'signature','传递甜蜜的讯号');
  if (value.posters.length > 1) {
    const dots = node(hero,'dots');
    value.posters.forEach((item,i) => {
      const dot = button(dots,'dot','',() => select(i),item.title);
      dot.setAttribute('aria-pressed',String(i === index));
    });
  }
  node(scroll,'notice',value.announcement);
  for (const section of value.sections) {
    if (!section.visible) continue;
    const box = section.id==='stories'
      ? button(scroll,'sample decor-stories',null,editStory,'编辑品牌资讯')
      : node(scroll,'sample decor-' + section.id);
    switch (section.id) {
      case 'fulfillment': {
        const pickup = node(box,'service','到店自提');
        node(pickup,'subtitle','预约取货');
        image(box,'cake-mark','/image/brand/sweet-signal.png','');
        const delivery = node(box,'service','同城配送');
        node(delivery,'subtitle','送到家');
        break;
      }
      case 'benefits':
        for (const [name,caption] of [['礼品卡','心意相赠'],['领券中心','新人福利'],['积分商城','积分兑礼']]) {
          const entry = node(box,'shortcut');
          node(entry,'ribbon',caption);
          node(entry,'entry',name);
        }
        break;
      case 'contact': {
        image(box,'gift-icon','/image/brand/home-gifts.png','');
        const title = node(box,'service','企业团购 / 定制服务');
        node(title,'subtitle','Group Orders & Custom Cakes');
        break;
      }
      case 'stories': {
        const story = value.slots.stories;
        box.dataset.layout = story.layout;
        box.dataset.tone = story.tone;
        image(box,'news-image',storyImage(story),'');
        if (story.layout==='image') break;
        const copy = node(box,'news-text');
        if (story.title) node(copy,'news-title',story.title);
        if (story.caption) node(copy,'news-copy',story.caption);
        if (story.cta) node(copy,'news-cta',story.cta);
        break;
      }
      case 'store': {
        const summary = node(box,'store-summary');
        const info = node(summary,'store-info');
        const {name,businessHours,address} = previewStore();
        node(info,'store-name',name + '  ›');
        const hours = node(info,'store-detail');
        node(hours,'store-clock');
        node(hours,'store-hours','营业时间　' + businessHours.open + '–' + businessHours.close);
        const location = node(info,'store-detail');
        image(location,'store-pin','/image/controls/location.png','');
        node(location,'store-address',address);
        image(summary,'store-art','/image/brand/home-store.png','');
        const links = node(box,'links');
        for (const [icon,label] of [['cake-active','蛋糕图鉴'],['wechat','添加微信']]) {
          const link = node(links,'store-link');
          if (label==='添加微信') link.className += ' decor-store-wechat';
          image(link,'store-icon','/image/controls/' + icon + '.png','');
          node(link,'store-label',label);
          if (label==='添加微信') link.onclick=showWechat;
        }
        break;
      }
    }
  }
}

function goodsPreview(scroll, value, image, category, products) {
  node(scroll,'shop-title',previewStore().name + '　›');
  const grid = node(scroll,'catalog');
  const rail = node(grid,'rail');
  node(rail,'rail-label','全部');
  for (const item of CATEGORIES) {
    const tag = node(rail,'rail-label',item.name);
    tag.setAttribute('aria-current',String(item.id===category));
  }
  const list = node(grid,'catalog-body');
  for (const id of ['collection','rewards']) {
    const slot = value.slots[id];
    if (!slot.visible) continue;
    const box = node(list,'spot decor-' + id);
    image(box,'spot-image',slot.src,'');
    node(box,'spot-caption',slot.caption);
    node(box,'spot-title',slot.title);
    if (slot.cta) node(box,'spot-cta',slot.cta + (slot.link==='none'?'':'　›'));
  }
  const banner = value.banners[category];
  const rows = products.filter(item=>item.category===category);
  const group = CATEGORIES.find(item=>item.id===category);
  if (!banner.visible || banner.src || banner.title || !rows[0]?.imageUrl) node(list,'group-title',group.name);
  if (banner.visible) {
    const hero = node(list,'category-cover');
    const src = banner.src || rows[0]?.imageUrl;
    if (src) {
      if (!banner.src) {
        hero.className += ' decor-auto-cover';
        const copy = node(hero,'banner-copy');
        node(copy,'banner-caption',group.subtitle);
        node(copy,'banner-name',(banner.title || group.name)+(banner.link==='none'?'':' ›'));
      }
      image(hero,'banner-image',src,'');
    } else node(hero,'empty-cover','待上架商品');
    if (banner.src && banner.title) node(hero,'banner-title',banner.title);
  }
  for (const product of rows.slice(0,3)) {
    const row = node(list,'sample-row');
    image(row,'sample-photo',product.imageUrl,'');
    const caption = node(row,'sample-name',product.name);
    node(caption,'sample-price','¥'+(product.priceCents/100).toFixed(2)+' 起');
  }
  if (!rows.length) node(list,'note','此分类上架商品后展示');
}

function myPreview(scroll,value,image,focused,choose) {
  node(scroll,'shop-title','我的');
  const example = membership({enabled:true,level:1,growth:0,scores:0,balanceCents:0});
  const header = node(scroll,'member-header');
  node(header,'account','Hi, 小甜');
  node(header,'profile','编辑个人资料 ›');
  const level = node(header,'level');
  image(level,'level-art','/image/brand/tier-'+example.tier.level+'.png','');
  image(level,'level-icon','/image/controls/scan.png','会员码');
  node(level,'level-name',example.tier.name+' ﹀');
  node(level,'level-hint',example.cardHint);
  const assets=node(scroll,'member-assets');
  for(const [name,amount] of [['余额',example.balance],['积分',example.scores],['权益卡',example.tier.name],['优惠券/码',0],['礼品卡',0]]) {
    const metric=node(assets,'member-metric');
    node(metric,'member-value',String(amount));
    node(metric,'member-label',name);
  }
  const orders = node(scroll,'order-center');
  image(orders,'order-icon','/image/brand/category-orders.png','');
  node(orders,'order-label','订单中心');
  node(orders,'order-all','查看全部 ›');
  const ids = MY_CARDS.filter(id=>value.slots[id].visible);
  const selected = ids.includes(focused) ? focused : ids[0];
  if (selected) {
    const slot = value.slots[selected];
    const hero = node(scroll,'my-card');
    image(hero,'my-photo',slot.src,'');
    const text = node(hero,'my-text');
    node(text,'my-caption',slot.caption);
    node(text,'my-title',slot.title+(slot.link==='none'?'':'　›'));
    if (slot.cta) node(text,'my-cta',slot.cta);
    if (ids.length>1) {
      const pager = node(scroll,'my-dots');
      ids.forEach(id=>{
        const dot=button(pager,'my-dot','',()=>choose(id),TITLES[id]);
        dot.setAttribute('aria-pressed',String(id===selected));
      });
    }
  }
  const menu = node(scroll,'my-menu','我的服务');
  const services = node(scroll,'services');
  for (const item of servicesMenu) {
    const cell = node(services,'my-service');
    image(cell,'service-icon','/image/'+item.icon+'.png','');
    node(cell,'service-name',item.name);
  }
  const store = previewStore();
  const support = node(scroll,'support');
  const actions = node(support,'support-actions');
  function contact(icon,label) {
    const action = node(actions,'my-contact');
    image(action,'contact-icon','/image/controls/'+icon+'.png','');
    node(action,'contact-name',label);
  }
  contact('phone','电话客服');
  contact('wechat','添加微信');
  const info = node(support,'my-info');
  if (store.businessHours) node(info,'hours','营业时间　'+store.businessHours.open+'–'+store.businessHours.close);
  node(info,'licenses','经营证照公示 ›');
}

function mountDecor(root, api) {
  const app = document.createElement('div');
  app.className = 'decor-editor';
  root.replaceChildren(app);
  const original = api.decoration();
  let value = normalize(structuredClone(original.draft || original.published));
  let selected = 0, drag = null, busy = false;
  let pageId = 'index', category = CATEGORIES[0].id, focused = MY_CARDS[0];
  const initial = defaults();
  const products = api.products().filter(row=>row.status===1 && !row.archived);
  const isPublished = JSON.stringify(value)===JSON.stringify(normalize(original.published));
  let saved = isPublished ? '当前发布版' : '草稿已保存';
  const top = node(app,'toolbar');
  const nav = node(top,'pages');
  const storyJump = button(top,'story-jump','编辑品牌资讯',editStory);
  const status = node(top,'status',saved);
  status.setAttribute('role','status');
  button(top,'history desk-btn','历史版本',history);
  button(top,'save desk-btn','保存草稿',() => persist(false));
  button(top,'publish desk-btn primary','发布装修',publish);
  const tabs = Object.entries(PAGES).map(([id,name])=>{
    const tab = button(nav,'page',name,()=>{
      pageId=id;
      render(true);
      if (app.getBoundingClientRect?.().top < 0) app.scrollIntoView({block:'start'});
    });
    tab.dataset.decorPage=id;
    return tab;
  });
  const main = node(app,'columns');
  const tools = node(main,'tools');
  const stage = node(main,'stage');
  const stageHead = heading(stage,'实时预览','在手机内滚动查看全部区块');
  button(stageHead,'preview','查看发布版 ↗',() => {
    if (status.dataset.edited) {
      const dialog = modal(app,'查看已发布的装修','先保存当前草稿，再查看顾客端。草稿不会在顾客端展示。');
      const row = node(dialog,'dialog-actions');
      button(row,'cancel desk-btn','继续编辑',() => dialog.close());
      button(row,'open desk-btn primary','保存并查看',async () => {
        dialog.close();
        if (await persist(false)) api.preview(pageId);
      });
      dialog.showModal();
    } else api.preview(pageId);
  });
  const frame = node(stage,'phone');
  let scroll;

  function showWechat() {
    const dialog=node(app,'qr-dialog',null,'dialog');
    node(dialog,'qr-title','添加门店微信');
    if (value.wechatQr) image(dialog,'qr-image',value.wechatQr,'门店微信二维码');
    else node(dialog,'qr-empty','门店尚未上传微信二维码');
    node(dialog,'qr-hint','请使用微信扫描二维码');
    button(dialog,'cancel desk-btn','关闭',()=>dialog.close());
    dialog.showModal();
  }

  function image(parent,cls,src,alt) {
    const img = node(parent,cls,null,'img');
    img.src = api.image(src);
    img.draggable = false;
    img.alt = alt;
    return img;
  }

  function preview(resetScroll = false) {
    const offset = scroll?.scrollTop || 0;
    frame.replaceChildren();
    const page = node(frame,'screen');
    page.style.setProperty('--decor-theme',value.theme);
    scroll = node(page,'scroll');
    if (pageId==='index') homePreview(scroll,value,selected,image,i=>{selected=i;render(true);},editStory,showWechat);
    if (pageId==='goods') goodsPreview(scroll,value,image,category,products);
    if (pageId==='my') myPreview(scroll,value,image,focused,id=>{focused=id;preview();});
    const bar = node(page,'tabs');
    for (const [id,title] of [['index','首页'],['goods','点单'],['code','会员码'],['cart','购物车'],['my','我的']]) {
      node(bar,'tab',title).setAttribute('aria-current',String(id===pageId));
    }
    if (!resetScroll) scroll.scrollTop = offset;
  }

  function changed() {
    saved = '有未保存的更改';
    status.dataset.edited = 'yes';
    status.textContent = saved;
  }

  async function run(message, job) {
    if (busy) return false;
    busy = true;
    main.inert = top.inert = true;
    status.textContent = message;
    try {
      await job();
      return true;
    } catch (error) {
      api.toast(error.message || '操作失败，请重试');
      return false;
    } finally {
      main.inert = top.inert = busy = false;
      status.textContent = saved;
    }
  }

  function persist(publishNow) {
    return run('正在保存…', async () => {
      const payload = structuredClone(value);
      for (const poster of payload.posters) {
        poster.title = poster.title.trim();
        if (!poster.title) throw new Error('请补全海报名称');
      }
      for (const [id,slot] of Object.entries(payload.slots)) {
        slot.title=slot.title.trim();
        if (!slot.title && !(id==='stories' && slot.layout==='image')) throw new Error('请补全「'+TITLES[id]+'」标题');
      }
      await api.saveDecor(payload,publishNow);
      delete status.dataset.edited;
      saved = publishNow ? '当前发布版' : '草稿已保存';
      value = payload;
      render();
      api.toast(publishNow ? '已发布到本地顾客端' : '草稿已保存');
    });
  }

  function publish() {
    const dialog = modal(app,'确认发布装修？','首页、点单页和「我的」将一并更新。可从历史版本找回发布前的内容。');
    const row = node(dialog,'dialog-actions');
    button(row,'cancel desk-btn','取消',() => dialog.close());
    button(row,'confirm desk-btn primary','确认发布',() => {
      dialog.close();
      return persist(true);
    });
    dialog.showModal();
  }

  function history() {
    const {published,history: previous} = api.decoration();
    const dialog = modal(app,'历史版本','载入会覆盖三个页面正在编辑的内容。重新发布后才会更新顾客端。');
    const list = node(dialog,'versions');
    for (const {at,value:version} of [{value:published}, ...previous]) {
      const row = node(list,'version');
      image(row,'version-cover',version.posters[0].src,'');
      const caption = node(row,'caption');
      node(caption,'version-date',at ? new Date(at).toLocaleString('zh-CN',{hour12:false}) : '当前发布版');
      node(caption,'note',version.posters.length + ' 张海报 · ' + version.sections.filter(s=>s.visible).length + ' 个区块');
      button(row,at ? 'restore' : 'reset','载入',() => {
        value = normalize(structuredClone(version));
        selected = 0;
        changed();
        render(true);
        dialog.close();
      });
    }
    button(dialog,'cancel desk-btn','关闭',() => dialog.close());
    dialog.showModal();
  }

  function upload(parent,cls,label,apply) {
    const input = node(parent,'upload-' + cls,null,'input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.hidden = true;
    input.multiple = cls === 'posters';
    input.onchange = () => run('正在处理图片…',async () => {
      const files = Array.from(input.files);
      input.value = '';
      if (!files.length) return;
      if (input.multiple && value.posters.length + files.length > MAX_POSTERS) {
        throw new Error('首页最多展示 ' + MAX_POSTERS + ' 张海报');
      }
      const items = [];
      for (const file of files) items.push({src:await api.readImage(file),file});
      apply(items);
      changed();
      render(cls!=='slot');
    });
    return button(parent,'pick-' + cls,label,() => input.click());
  }

  function move(list,from,to) {
    if (from === to || !list[to]) return;
    const [moved] = list.splice(from,1);
    list.splice(to,0,moved);
    if (list === value.posters) selected = to;
    changed();
    render(list === value.posters);
  }

  function sortControls(row,list,i) {
    const item = list[i];
    const label = item.title || SECTIONS[item.id];
    row.dataset.id = item.id;
    row.draggable = true;
    row.ondragstart = e => {
      drag = {list,i};
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain',item.id);
    };
    row.ondragover = e => {
      if (drag?.list !== list) return;
      e.preventDefault();
      row.classList.add('decor-destination');
    };
    row.ondragleave = () => row.classList.remove('decor-destination');
    row.ondragend = () => { drag = null; };
    row.ondrop = e => {
      e.preventDefault();
      if (drag?.list === list) move(list,drag.i,i);
      drag = null;
      row.classList.remove('decor-destination');
    };
    const isPoster = list === value.posters;
    button(row,'up',isPoster ? '←' : '↑',() => move(list,i,i-1),'前移' + label).disabled = i === 0;
    button(row,'down',isPoster ? '→' : '↓',() => move(list,i,i+1),'后移' + label).disabled = i === list.length - 1;
  }

  function posters() {
    const panel = node(tools,'panel');
    const head = heading(panel,'首页海报','建议使用 800 × 833 像素的图片。上传的图片会完整展示，仅内置海报带有品牌落款。拖动可排序，图中文字请通过换图更新。');
    node(head,'limit',value.posters.length + ' / ' + MAX_POSTERS);
    const thumbnails = node(panel,'posters');
    value.posters.forEach((item,i) => {
      const row = node(thumbnails,'poster');
      const thumb = button(row,'thumb','',() => {selected = i;render(true);},item.title);
      thumb.setAttribute('aria-pressed',String(selected === i));
      image(thumb,'cover',item.src,item.title);
      node(thumb,'number',String(i+1));
      sortControls(row,value.posters,i);
    });
    const add = upload(thumbnails,'posters','添加海报',items => {
      selected = value.posters.length;
      items.forEach(({file,src},i) => value.posters.push({
        src, id:'p'+Date.now()+'-'+i, link:'none',
        title:Array.from(file.name.replace(/\.[^.]+$/,'').trim()).slice(0,30).join('') || '新海报'
      }));
    });
    add.disabled = value.posters.length >= MAX_POSTERS;
    const line = node(panel,'poster-edit');
    const poster = value.posters[selected];
    const title = field(line,'poster-title','海报名称',poster.title,name => {
      poster.title = name;
      changed();
    });
    title.maxLength = 30;
    title.placeholder = '海报名称';
    upload(line,'replace','替换图片',items => {poster.src = items[0].src;});
    button(line,'remove','移除',() => {
      value.posters.splice(selected,1);
      selected = Math.min(selected,value.posters.length-1);
      changed();
      render(true);
    }).disabled = value.posters.length === 1;
    linkField(panel,poster,'poster-link');
  }

  function brand() {
    const panel = node(tools,'panel');
    heading(panel,'品牌与公告');
    const logo = node(panel,'brand-row');
    node(logo,'label','品牌标志');
    const mark = node(logo,'logo');
    image(mark,'logo-image',value.logo,'品牌标志');
    upload(logo,'logo','上传标志',items => {value.logo = items[0].src;});
    if (value.logo !== LIGHT_LOGO) button(logo,'undo','恢复默认',() => {
      value.logo = LIGHT_LOGO;
      changed();
      render(true);
    });
    const qr = node(panel,'wechat-editor');
    node(qr,'label','门店微信二维码');
    const qrFrame=node(qr,'wechat-frame');
    if (value.wechatQr) image(qrFrame,'wechat-preview',value.wechatQr,'门店微信二维码');
    else node(qrFrame,'wechat-empty','尚未上传');
    const qrActions=node(qr,'wechat-actions');
    upload(qrActions,'wechat','上传微信二维码',files=>{value.wechatQr=files[0].src;});
    if (value.wechatQr) button(qrActions,'wechat-remove','移除',()=>{value.wechatQr='';changed();render(true);});
    node(qr,'wechat-hint','仅展示给主动点击「添加微信」的顾客。请上传本人微信名片二维码原图，确认微信号和二维码清晰可辨。');
    const row = node(panel,'brand-row');
    node(row,'label','主题色');
    const palette = node(row,'palette');
    const tint = color => {
      value.theme = color;
      colorInput.value = color;
      code.textContent = color.toUpperCase();
      mark.style.background = color;
      for (const swatch of swatches) swatch.setAttribute('aria-pressed',String(swatch.dataset.color === color));
      changed();
      preview();
    };
    const swatches = COLORS.map(([color,name]) => {
      const swatch = button(palette,'swatch','',() => tint(color),name);
      swatch.style.background = swatch.dataset.color = color;
      swatch.setAttribute('aria-pressed',String(color === value.theme.toLowerCase()));
      return swatch;
    });
    mark.style.background = value.theme;
    const colorInput = field(palette,'theme','自定义主题色',value.theme,tint,'color');
    const code = node(palette,'hex',value.theme.toUpperCase());
    const note = node(panel,'brand-row');
    node(note,'label','门店公告');
    const input = field(note,'announcement','门店公告',value.announcement,content => {
      value.announcement = content;
      count.textContent = content.length + '/60';
      changed();
      const text = scroll.querySelector('.decor-notice');
      text.textContent = content;
      if (content) text.scrollIntoView({block:'nearest'});
    });
    input.maxLength = 60;
    input.placeholder = '例如  今日预订，明日可取';
    const count = node(note,'count',value.announcement.length + '/60');
  }

  function sections() {
    const panel = node(tools,'panel');
    heading(panel,'首页区块','拖动调整展示顺序，关闭开关可隐藏区块');
    value.sections.forEach((item,i) => {
      const row = node(panel,'section');
      node(row,'grip','⠿');
      node(row,'section-title',SECTIONS[item.id]);
      if (item.id==='stories') button(row,'story-edit','编辑',editStory);
      sortControls(row,value.sections,i);
      visibility(row,item,SECTIONS[item.id]);
    });
  }

  function visibility(parent,item,label) {
    const toggle=button(parent,'toggle','',()=>{
      if (item.visible && value.sections.includes(item) && value.sections.filter(entry=>entry.visible).length===1) {
        return api.toast('请至少保留一个首页区块');
      }
      item.visible=!item.visible;
      if (item.id==='stories') value.slots.stories.visible=item.visible;
      changed();
      render();
      if (item.id==='stories' && item.visible) showStory();
    },label);
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-checked',String(item.visible));
  }

  function linkField(parent, item, cls='link', update=changed) {
    const row=node(parent,'input-row',null,'label');
    node(row,'label','点击跳转');
    const input=node(row,cls,null,'select');
    for (const link of LINKS) node(input,'option',link.name,'option').value=link.id;
    input.value=item.link;
    input.onchange=()=>{item.link=input.value;update();};
  }

  function showStory() {
    const box=scroll.querySelector('.decor-stories');
    if (box?.getBoundingClientRect) {
      scroll.scrollTop += box.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 10;
    }
  }

  function editStory() {
    const panel=tools.querySelector('.decor-story-settings');
    panel.scrollIntoView({block:'start'});
    panel.focus?.({preventScroll:true});
    showStory();
  }

  function storyOptions(panel,item,modified) {
    function choices(parent,key,label,options) {
      const row=node(parent,'input-row');
      node(row,'label',label);
      const group=node(row,'choices');
      group.setAttribute('role','group');
      group.setAttribute('aria-label',label);
      const controls=options.map(({id,name})=>{
        const choice=button(group,'choice',name,()=>{
          if (id===item[key]) return;
          item[key]=id;
          for (const control of controls) control.setAttribute('aria-pressed',String(control===choice));
          textFields.hidden=item.layout==='image';
          modified();
        });
        choice.dataset[key]=id;
        choice.setAttribute('aria-pressed',String(id===item[key]));
        return choice;
      });
    }
    choices(panel,'layout','展示方式',STORY_LAYOUTS);
    const textFields=node(panel,'story-fields');
    textFields.hidden=item.layout==='image';
    choices(textFields,'tone','文字颜色',STORY_TONES);
    return textFields;
  }

  function slotPanel(id,categoryName) {
    const isBanner=Boolean(categoryName);
    const item=isBanner ? value.banners[id] : value.slots[id];
    const panel=node(tools,'panel decor-slot');
    panel.dataset.slot=id;
    const label=isBanner ? '分类横幅' : TITLES[id];
    let hint=isBanner?'建议上传 3∶1 横图。未上传时，标题与首件商品主图并排展示。':'';
    if (id==='stories') {
      panel.className+=' decor-story-settings';
      panel.tabIndex=-1;
      hint='建议使用 992 × 416 像素的横图。选用纯图片会保留原文案。';
    }
    const header=heading(panel,label,hint);
    const visibilityRow=id==='stories'?value.sections.find(row=>row.id==='stories'):item;
    visibility(header,visibilityRow,label);
    if (isBanner) {
      const choices=node(panel,'categories');
      for (const cat of CATEGORIES) {
        const tab=button(choices,'category',cat.name,()=>{category=cat.id;render();});
        tab.dataset.category=cat.id;
        tab.setAttribute('aria-pressed',String(cat.id===id));
      }
    }
    function inspect() {
      if (pageId==='my') focused=id;
      preview();
      if (id==='stories') showStory();
    }
    const modified=()=>{changed();inspect();};
    const row=node(panel,'slot-image');
    const src=item.src || (isBanner && products.find(p=>p.category===id)?.imageUrl);
    if (src) image(row,isBanner?'thumbnail decor-banner-thumbnail':'thumbnail',src,label);
    else node(row,'thumbnail decor-placeholder','暂无商品');
    const actions=node(row,'image-actions');
    upload(actions,'slot','更换图片',files=>{
      if (pageId==='my') focused=id;
      item.src=files[0].src;
      if (id==='stories') showStory();
    });
    const fallback=isBanner?'':initial.slots[id].src;
    if (item.src!==fallback) button(actions,'default-image',isBanner?'跟随商品':'恢复默认',()=>{
      item.src=fallback;
      changed();
      render();
      if (id==='stories') showStory();
    });
    if (pageId==='my' || (id==='stories' && item.visible)) button(actions,'inspect','定位预览',inspect);
    const fields=id==='stories'?storyOptions(panel,item,modified):panel;
    for (const [key,name,max] of [['title','标题',16],['caption','副标题',32],['cta','按钮文案',12]]) {
      if (isBanner && key!=='title') continue;
      const line=node(fields,'input-row',null,'label');
      node(line,'label',name);
      const input=field(line,'slot-'+key,label+name,item[key],content=>{item[key]=content;modified();});
      input.maxLength=max;
      input.onfocus=inspect;
      input.placeholder=isBanner?'选填，留空仅展示图片':key==='title'?'填写标题':'选填';
    }
    linkField(panel,item,'link',modified);
  }

  function render(resetScroll) {
    tools.replaceChildren();
    storyJump.hidden=pageId!=='index';
    tabs.forEach(tab=>tab.setAttribute('aria-pressed',String(tab.dataset.decorPage===pageId)));
    if (pageId==='index') {
      posters();
      brand();
      sections();
      slotPanel('stories');
    } else if (pageId==='goods') {
      slotPanel('collection');
      slotPanel('rewards');
      slotPanel(category,CATEGORIES.find(item=>item.id===category).name);
    } else {
      for (const card of MY_CARDS) slotPanel(card);
    }
    preview(resetScroll);
  }
  render(true);
}

module.exports = {mountDecor};
