'use strict';
const { initialShopContact, shopContactMethods } = require('../../utils/shop-contact');

const stories = [
  ['樱桃的红，庆祝的红','Cherry on Top','08','留一点空白，让樱桃成为主角。','切蛋糕之前，先把蜡烛和贺卡摆在一边。等人都到齐，再请今天的主角点上第一支蜡烛。','樱桃的亮红和细腻的奶油很相配。挑一块素色桌布，挪到窗边，光就会落在樱桃的弧线上。'],
  ['一场草莓茶会','Strawberry Days','03','一壶清茶和几片草莓蛋糕，是刚刚好的下午茶。','先把小碟放到冰箱冷藏一会儿。上桌时，草莓的切面朝向客人，白瓷碟会衬出果肉的颜色。','一杯清爽的红茶不用加糖，等热气散去一些再喝，刚好接住草莓的酸甜。'],
  ['小小的生日仪式','Make a Wish','01','写一句只有你们懂的祝福。','不妨用初次相遇的日期，代替常见的生日数字。把曾经一起走过的街道画在贺卡上，也可以只留一个小小的记号。','先选人数和尺寸，再向门店确认字数、插牌和装饰，给祝福留出足够的位置。'],
  ['午后的奶油色','Sunday Table','04','同一抹粉色，换个角度就有不同的层次。','拍照时可以先把顶灯关掉。让日光从一侧照过来，裙边一样的裱花就会留下浅浅的阴影。','试着把相机放低一些，在画面边缘留一把甜品叉。有人伸手来取第一块的瞬间，往往比静物更生动。'],
  ['一口大小的甜','A Little Treat','06','两三位好友，也值得摆一桌甜点。','挑选蛋糕前，先想想大家是在正餐之后浅尝，还是专程来吃一顿下午茶。前者可以切薄一些，后者则适合多准备几份。','多备两只干净的小碟，不同口味分开盛，下一口还能尝到它原来的味道。'],
  ['礼物抵达之前','With Love','02','把取货与见面之间的时间也安排好。','给朋友准备蛋糕时，先问清楚当天是否方便接收、有没有地方冷藏，再确认尺寸和口味。','取货后把蛋糕盒平放，避免阳光直晒。保存方式和最佳食用时间请以门店随盒说明为准。']
].map(([title,tag,photo,summary,first,last],id)=>({
  id,title,tag,summary,first,last,photo:'/image/goods/商品_'+photo+'.jpg'
}));

const journal = require('./journal');

Page({
  data: { ...initialShopContact },
  data: {
    stories, story:null, service:false, following:false, liked:false, comments:[], summaryOpen:false,
    types:['企业团购','生日定制','宴会甜点'], type:'企业团购', people:'', needs:'', ticket:null
  },
  onLoad(options = {}) {
    if (options.view === 'service') {
      wx.setNavigationBarTitle({title:'团购与定制'});
      this.setData({service:true});
    } else if (options.article !== undefined) {
      const story = stories[Number(options.article)];
      if (!story) return;
      wx.setNavigationBarTitle({title:'甜讯手记'});
      this.setData({ story, following:journal.following, liked:journal.likes.has(story.id),
        comments:journal.comments.get(story.id) || [] });
    }
  },
  onShow() { this._visible = true; },
  onHide() { this._visible = false; this.closeShopContact(); },
  onUnload() { this.onHide(); },
  open(e) {
    const id = Number(e.currentTarget.dataset.id);
    if (stories[id]) wx.navigateTo({url:'/pages/stories/stories?article='+id});
  },
  toggleSummary() { this.setData({summaryOpen:!this.data.summaryOpen}); },
  follow() {
    const following = !this.data.following;
    journal.following = following;
    this.setData({following});
    wx.showToast({title:following?'本次浏览已关注':'已取消关注',icon:'none'});
  },
  like() {
    const { story, liked } = this.data;
    if (liked) journal.likes.delete(story.id);
    else journal.likes.add(story.id);
    this.setData({ liked:!liked });
  },
  comment() {
    wx.showModal({
      title:'写留言 · 仅本地可见',editable:true,placeholderText:'说说你的感受',confirmText:'保存',
      success:res=>{
        if (!this._visible || !res.confirm) return;
        const text = (res.content || '').trim();
        if (!text || text.length>120) return wx.showToast({title:'请输入1至120字',icon:'none'});
        const comments = [{ id:Date.now(), text }, ...this.data.comments].slice(0, 30);
        journal.comments.set(this.data.story.id, comments);
        this.setData({ comments });
        wx.showToast({title:'已保存到文末',icon:'none'});
      }
    });
  },
  showCakes() { wx.navigateTo({url:'/pages/collection/collection'}); },
  showStores() { wx.navigateTo({url:'/pages/stores/stores'}); },
  chooseType(e) {
    const type = e.currentTarget.dataset.type;
    if (this.data.types.includes(type)) this.setData({ type });
  },
  peopleInput(e) { this.setData({people:e.detail.value}); },
  needsInput(e) { this.setData({needs:e.detail.value}); },
  createTicket() {
    const {type, people, needs} = this.data;
    if (!/^[1-9]\d{0,3}$/.test(people)) return wx.showToast({title:'请填写1至9999人的整数',icon:'none'});
    if (!needs.trim()) return wx.showToast({title:'请填写日期、口味等需求',icon:'none'});
    const ticket = {type,people,needs:needs.trim().slice(0,180)};
    this.setData({ticket});
  },
  editTicket() {
    const {type,people,needs} = this.data.ticket;
    this.setData({type,people,needs,ticket:null});
  },
  copyTicket() {
    const { ticket } = this.data;
    if (!ticket) return;
    const data = [ticket.type, ticket.people + ' 人', ticket.needs].join('\n');
    const fallback = () => wx.showModal({ title:'请手动复制咨询内容', content:data, showCancel:false });
    if (typeof wx.setClipboardData !== 'function') return fallback();
    wx.setClipboardData({ data, fail:() => { if (this._visible) fallback(); } });
  },
  ...shopContactMethods
});
