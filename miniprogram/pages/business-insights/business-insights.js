'use strict';

const staff = require('../../services/staff');
const marketing = require('../../services/marketing');
const { PERIODS, METRICS, overview, chart } = require('./model');

const clean = {
  report:null,points:[],ticks:[],selected:null,peak:'',metric:'netCents',expanded:false,
  showRules:false,showDetails:false,error:''
};
const dataset = event => event && event.currentTarget && event.currentTarget.dataset || {};

function denied(error) {
  return error && (['FORBIDDEN','UNAUTHENTICATED','OPS_FORBIDDEN'].includes(error.code) || staff.isAccessError(error));
}

Page({
  data:{ ...clean, days:7, periods:PERIODS, metrics:METRICS, state:'idle', authorized:false },
  onLoad() {
    this._active = this._firstShow = true;
    this._sequence = 0;
    return this.load();
  },
  onShow() {
    this._active = true;
    if (this._firstShow) { this._firstShow=false; return; }
    return this.load();
  },
  onHide() {
    this._active = this._firstShow = false;
    this._sequence++;
    this.setData({...clean,state:'idle',authorized:false});
  },
  onUnload() { this.onHide(); },
  current(sequence) { return this._active && sequence === this._sequence; },
  revoke() {
    this._sequence++;
    const title = '当前账号没有经营数据权限';
    this.setData({...clean,state:'denied',authorized:false,error:title});
    wx.showToast({title,icon:'none'});
    wx.navigateBack({delta:1,fail:()=>wx.switchTab({url:'/pages/my/my'})});
  },
  async load() {
    if (!this._active || this.data.state==='checking') return;
    const sequence = ++this._sequence;
    this.setData({...clean,state:'checking',authorized:false});
    try {
      const access = await staff.getCapabilities();
      if (!this.current(sequence)) return;
      if (!access || access.staffEnabled!==true || access.canUseStaffWorkbench!==true ||
          !['admin','super_admin'].includes(access.role)) return this.revoke();
      this.setData({authorized:true});
      return this.fetchReport(this.data.days);
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revoke();
      this.setData({...clean,state:'error',error:'权限校验失败，请稍后重试'});
    }
  },
  async fetchReport(days) {
    if (!this._active || !this.data.authorized || !PERIODS.some(item=>item.days===days)) return;
    const sequence = ++this._sequence;
    const metric = this.data.metric;
    this.setData({...clean,state:'loading',days,metric});
    try {
      const data = await marketing.ops('insights',{days});
      if (!this.current(sequence)) return;
      const report = overview(data,days);
      this.setData({report,state:'ready',...chart(report.series,days,metric)});
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revoke();
      const code = error && error.code;
      let message = '经营数据加载失败，请重试';
      if (code==='CLUB_DISABLED' || code==='FORBIDDEN_ACTION') message='经营服务暂未启用，请联系门店负责人';
      if (code==='REPORT_INVALID' || /^OPS_/.test(code)) message = error.message || message;
      this.setData({...clean,state:'error',error:message});
    }
  },
  onPeriod(event) {
    const days = Number(dataset(event).days);
    if (days!==this.data.days) return this.fetchReport(days);
  },
  onRefresh() {
    if (this.data.state==='loading') return;
    return this.data.authorized ? this.fetchReport(this.data.days) : this.load();
  },
  ready() { return this._active && this.data.authorized && this.data.state==='ready'; },
  onMetric(event) {
    const {key} = dataset(event);
    if (!this.ready() || key===this.data.metric || !METRICS.some(metric=>metric.key===key)) return;
    const view = chart(this.data.report.series,this.data.days,key);
    view.selected = view.points[this.data.selected.index];
    this.setData(view);
  },
  onPoint(event) {
    const index = Number(dataset(event).index);
    if (this.ready() && Number.isInteger(index) && this.data.points[index]) this.setData({selected:this.data.points[index]});
  },
  onStep(event) {
    if (!this.ready()) return;
    const offset = Number(dataset(event).offset);
    const selected = this.data.points[this.data.selected.index + offset];
    if (Math.abs(offset)===1 && selected) this.setData({selected});
  },
  onRank() { if (this.ready()) this.setData({expanded:!this.data.expanded}); },
  onRules() { if (this.ready()) this.setData({showRules:!this.data.showRules}); },
  onDetails() { if (this.ready()) this.setData({showDetails:!this.data.showDetails}); }
});
