'use strict';

const staff = require('../../services/staff');
const admin = require('../../services/decoration-admin');
const {defaults, normalize, LINKS, CATEGORIES, STORY_LAYOUTS, STORY_TONES, storyImage} = require('../../utils/decoration');

const pages = [
  {id:'index',name:'首页',keys:['stories']},
  {id:'goods',name:'点单页',keys:['collection','rewards']},
  {id:'my',name:'我的',keys:['myCollection','myStories','myRewards']}
];
const labels = {stories:'品牌资讯',collection:'蛋糕图鉴',rewards:'会员福利',
  myCollection:'甜讯蛋糕图鉴',myStories:'品牌手记',myRewards:'领券中心',
  fulfillment:'到店自提与同城配送',benefits:'礼品卡、领券与积分',contact:'团购与定制',store:'门店信息'};
const colors = [['#761f26','樱桃红'],['#b24d69','莓果粉'],['#8b5935','焦糖棕'],['#386354','松针绿'],['#495d85','雾霾蓝'],['#72527e','丁香紫']]
  .map(([value,name],i)=>({value,name,cls:'tone-'+i}));
const canManage = cap => cap && cap.canUseStaffWorkbench===true && ['admin','super_admin'].includes(cap.role);
const linkLabel = id => LINKS.find(link=>link.id===id).name;
const timeText = time => {
  const date=new Date(time);
  const pad=n=>String(n).padStart(2,'0');
  return (date.getMonth()+1)+'月'+date.getDate()+'日 '+pad(date.getHours())+':'+pad(date.getMinutes());
};
function clear() {
  return {authorized:false,error:'',busy:false,dirty:false,status:'',sheet:'',edit:null,storySrc:'',
    posters:[],cards:[],banners:[],sections:[],history:[],announcement:'',logo:'',wechatQr:'',theme:'',editError:''};
}

Page({
  data:{...clear(),tab:'index',pages,colors,links:LINKS,storyLayouts:STORY_LAYOUTS,storyTones:STORY_TONES},
  onLoad() { this._epoch=0; },
  onShow() {
    this._active=true;
    // 微信可能先完成选图回调，再触发页面 onShow。两种顺序都保留正在编辑的内容。
    if (this._returningFromPicker || this._picking) {
      this._returningFromPicker=false;
      return;
    }
    return this.load();
  },
  onHide() {
    if (this._picking) this._returningFromPicker=true;
    else this.release();
  },
  onUnload() {this.release();},
  release() {
    this._active=false;
    this._returningFromPicker=false;
    this._epoch++;
    this._state=this._draft=this._prompt=null;
    this.setData(clear());
  },
  async load() {
    const epoch=++this._epoch;
    this.setData(clear());
    try {
      const cap=await staff.getCapabilities();
      if (!this._active || this._epoch!==epoch) return;
      if (!canManage(cap)) throw new Error('只有门店管理员可以装修店铺');
      this.useState(admin.read(wx));
      if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
    } catch (e) {
      if (this._active && this._epoch===epoch) this.setData({error:e.message||'暂时无法读取装修内容'});
    }
  },
  onDecorationChange() {
    if (!this.ready() || this.data.dirty || this.data.sheet) return;
    const state=admin.read(wx);
    if (state.revision!==this._state.revision) this.useState(state);
  },
  useState(state) {
    this._state=state;
    this._draft=normalize(state.draft);
    const history=state.history.map(item=>({time:timeText(item.at),count:item.value.posters.length}));
    this.setData({authorized:true,history,dirty:false,
      status:JSON.stringify(state.draft)===JSON.stringify(state.published)?'当前发布版':'草稿已保存'});
    this.render();
  },
  render() {
    const d=this._draft;
    const cards=pages.find(p=>p.id===this.data.tab).keys.map(key=>({
      ...d.slots[key],key,label:labels[key],to:linkLabel(d.slots[key].link),
      src:key==='stories'?storyImage(d.slots[key]):d.slots[key].src
    }));
    const banners=CATEGORIES.map(({id,name})=>({...d.banners[id],key:id,label:name,to:linkLabel(d.banners[id].link)}));
    this.setData({cards,banners,posters:d.posters,logo:d.logo,wechatQr:d.wechatQr,theme:d.theme,announcement:d.announcement,
      sections:d.sections.map(s=>({...s,label:labels[s.id]}))});
  },
  ready() {return this._active && this.data.authorized && !this.data.busy && !this._prompt;},
  dirty() {
    if (!this.data.dirty && wx.enableAlertBeforeUnload) wx.enableAlertBeforeUnload({message:'装修尚未保存，确认离开吗？'});
    this.setData({dirty:true,status:'有未保存的更改'});
  },
  onTab(e) {
    const tab=e.currentTarget.dataset.id;
    if (!this.ready() || this.data.sheet || !pages.some(p=>p.id===tab)) return;
    this.setData({tab});
    this.render();
  },
  onOpen(e) {
    if (!this.ready()) return;
    const {kind,key}=e.currentTarget.dataset;
    const d=this._draft;
    const raw=kind==='poster'?d.posters[Number(key)]:kind==='banner'?d.banners[key]:d.slots[key];
    if (!raw) return;
    const label=kind==='poster'?'轮播海报 '+(Number(key)+1):kind==='banner'?CATEGORIES.find(c=>c.id===key).name+'横幅':labels[key];
    this.setData({sheet:'edit',kind,key,edit:{...raw},label,editError:'',storySrc:key==='stories'?storyImage(raw):'',
      linkIndex:LINKS.findIndex(l=>l.id===raw.link),hasCta:kind==='slot'});
  },
  onClose() {if (this.ready()) this.setData({sheet:'',edit:null,storySrc:'',editError:''});},
  onSheetTap(){},
  onField(e) {
    const key=e.currentTarget.dataset.field;
    if (this.ready() && ['caption','title','cta'].includes(key)) this.setData({['edit.'+key]:e.detail.value,editError:''});
  },
  onStoryStyle(e) {
    const {kind,key,edit}=this.data;
    if (!this.ready() || !edit || kind!=='slot' || key!=='stories') return;
    const {field,value}=e.currentTarget.dataset;
    const choices=field==='layout'?STORY_LAYOUTS:field==='tone' && edit.layout!=='image'?STORY_TONES:[];
    if (!choices.some(option=>option.id===value)) return;
    // 切换为纯图片时只隐藏文案，方便切回图文继续编辑。
    const patch={['edit.'+field]:value,editError:''};
    if (field==='layout') patch.storySrc=storyImage({...edit,layout:value});
    this.setData(patch);
  },
  onLink(e) {
    const i=Number(e.detail.value);
    if (this.ready() && LINKS[i]) this.setData({'edit.link':LINKS[i].id,linkIndex:i});
  },
  onEditVisible() {if (this.ready()) this.setData({'edit.visible':!this.data.edit.visible});},
  setEditPicture(src) {
    const {key,edit}=this.data;
    this.setData({'edit.src':src,storySrc:key==='stories'?storyImage({...edit,src}):''});
  },
  onResetPicture() {
    if (!this.ready()) return;
    const {kind,key}=this.data;
    if (kind==='poster') return;
    this.setEditPicture(kind==='banner'?'':defaults().slots[key].src);
  },
  onApply() {
    if (!this.ready() || !this.data.edit) return;
    const {kind,key,edit}=this.data;
    const value={...edit,title:edit.title.trim()};
    const imageOnly=kind==='slot' && key==='stories' && value.layout==='image';
    if (kind!=='banner' && !imageOnly && !value.title) return this.setData({editError:'请填写标题'});
    const draft=normalize(this._draft);
    if (kind==='poster') draft.posters[Number(key)]=value;
    else if (kind==='banner') draft.banners[key]=value;
    else {
      draft.slots[key]=value;
      if (key==='stories') draft.sections.find(s=>s.id==='stories').visible=value.visible;
    }
    try {this._draft=admin.validate(draft);}
    catch (e) {this.setData({editError:e.message});return;}
    this.onClose();this.dirty();this.render();
  },
  async onImage(e) {
    if (!this.ready()) return;
    const mode=e.currentTarget.dataset.mode;
    if (mode==='add' && this._draft.posters.length>=8) return;
    const epoch=this._epoch;
    this._picking=true;
    this.setData({busy:true});
    try {
      const src=await admin.chooseImage(wx);
      if (!src || !this._active || this._epoch!==epoch) return;
      if (mode==='edit') {this.setEditPicture(src);return;}
      if (mode==='logo') this._draft.logo=src;
      else if (mode==='wechat') this._draft.wechatQr=src;
      else if (mode==='add') this._draft.posters.push({id:'poster-'+Date.now(),title:'新海报 '+(this._draft.posters.length+1),src,link:'none'});
      this.dirty();this.render();
    } catch (error) {
      if (this._active && epoch===this._epoch) wx.showToast({title:error.message||'未能读取图片',icon:'none'});
    } finally {
      this._picking=false;
      if (this._active && epoch===this._epoch) this.setData({busy:false});
    }
  },
  onWechatReset() {
    if (!this.ready()) return;
    this._draft.wechatQr='';
    this.dirty();
    this.render();
  },
  onAnnouncement(e) {
    if (!this.ready()) return;
    this._draft.announcement=e.detail.value.slice(0,60);
    this.setData({announcement:this._draft.announcement});this.dirty();
  },
  onColor(e) {
    const theme=e.currentTarget.dataset.value;
    if (!this.ready() || !colors.some(c=>c.value===theme)) return;
    this._draft.theme=theme;this.setData({theme});this.dirty();
  },
  onLogoReset(){if(this.ready()){this._draft.logo=defaults().logo;this.dirty();this.render();}},
  onMove(e) {
    if (!this.ready()) return;
    const {kind,index,step}=e.currentTarget.dataset;
    const rows=kind==='poster'?this._draft.posters:this._draft.sections;
    const i=Number(index), j=i+Number(step);
    if (!rows[i] || !rows[j]) return;
    [rows[i],rows[j]]=[rows[j],rows[i]];
    this.dirty();this.render();
  },
  onToggle(e) {
    if (!this.ready()) return;
    const {kind,key}=e.currentTarget.dataset;
    const d=this._draft;
    const item=kind==='banner'?d.banners[key]:kind==='section'||key==='stories'?d.sections.find(s=>s.id===key):d.slots[key];
    if (!item) return;
    if (item.visible && d.sections.includes(item) && d.sections.filter(s=>s.visible).length===1) {
      return wx.showToast({title:'首页至少保留一个区块',icon:'none'});
    }
    item.visible=!item.visible;
    d.slots.stories.visible=d.sections.find(s=>s.id==='stories').visible;
    this.dirty();this.render();
  },
  confirm(title,content,confirmText,work) {
    if (!this.ready()) return;
    const token=this._prompt={};
    wx.showModal({title,content,confirmText,confirmColor:'#a32742',
      success:r=>{
        if (token!==this._prompt) return;
        this._prompt=null;
        if (r.confirm && this.ready()) return work();
      },fail:()=>{if(token===this._prompt)this._prompt=null;}});
  },
  onRemove(e) {
    if (!this.ready() || this._draft.posters.length<2) return;
    const i=Number(e.currentTarget.dataset.index);
    this.confirm('移除这张海报？','保留其他海报和展示位。','移除',()=>{
      this._draft.posters.splice(i,1);this.dirty();this.render();
    });
  },
  onHistory(){if(this.ready())this.setData({sheet:'history'});},
  onRestore(e) {
    const i=Number(e.currentTarget.dataset.index);
    this.confirm('载入装修版本？','将替换当前编辑内容，重新发布后顾客才能看到更改。','载入',()=>{
      this._draft=normalize(i<0?this._state.published:this._state.history[i].value);
      this.onClose();this.dirty();this.render();
    });
  },
  onSave(){return this.save(false);},
  onPublish(){
    this.confirm('发布门店装修？','首页、点单页和「我的」将同步更新。上一个发布版本可从历史版本找回。','确认发布',()=>this.save(true));
  },
  async save(publish) {
    if (!this.ready() || this.data.sheet) return;
    const epoch=this._epoch;
    this.setData({busy:true});
    try {
      const cap=await staff.getCapabilities();
      if (!this._active || epoch!==this._epoch) return;
      if (!canManage(cap)) throw Object.assign(new Error('门店装修权限已失效'),{code:'STAFF_FORBIDDEN'});
      const state=await admin.save(wx,this._draft,publish,this._state.revision);
      if (!this._active || epoch!==this._epoch) return;
      this.useState(state);
      if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
      wx.showToast({title:publish?'已发布装修':'草稿已保存',icon:'success'});
    } catch (error) {
      if (!this._active || epoch!==this._epoch) return;
      if (staff.isAccessError(error)) {
        this.release();this._active=true;this.setData({error:'门店装修权限已失效'});
      } else if (/其他页面|其他设备/.test(error.message)) {
        this.setData({busy:false});
        this.confirm('装修版本已更新','其他页面已保存新版本。重新载入会放弃当前未保存的编辑。','重新载入',()=>this.load());
      } else wx.showToast({title:error.message||'保存失败，请稍后重试',icon:'none'});
    } finally {if(this._active && epoch===this._epoch)this.setData({busy:false});}
  },
  onPreview(){
    if (!this.ready()) return;
    const path=this.data.tab;
    const open=()=>wx.switchTab({url:'/pages/'+path+'/'+path});
    if (this.data.dirty) this.confirm('先保存当前草稿？','将先保存草稿，再查看顾客当前看到的发布版。','保存查看',async()=>{
      await this.save(false);
      if (this.ready() && !this.data.dirty) open();
    });
    else open();
  }
});
