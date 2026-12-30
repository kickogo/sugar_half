'use strict';

const staff = require('../../services/staff');
const marketing = require('../../services/marketing');
const model = require('./model');

const titles = {
  detail: '会员资料', adjust: '调整积分', status: '会员状态', stock: '编辑库存',
  offer: '配置优惠券', issue: '发行礼品卡', void: '作废礼品卡', redeem: '权益核销'
};
const fields = {
  adjust: ['targetOpenid','delta','reason'], status: ['reason'], stock: ['stock','reason'],
  offer: ['title','face','threshold','days','reason'], issue: ['amount','days','reason'],
  void: ['reason'], redeem: ['benefitCode']
};
const notify = title => wx.showToast({ title, icon: 'none' });

function editor(screen = 'list', current = null) {
  const form = { reason: '', delta: '', benefitCode: '', targetOpenid: '', amount: '', days: '', subtract: false };
  if (screen === 'stock') Object.assign(form, { stock: String(current.stock), enabled: current.enabled });
  if (screen === 'offer') {
    const { title, face, threshold, days, enabled } = current;
    Object.assign(form, { title, face, threshold, days: String(days), enabled });
  }
  return { screen, current, form, scanning: false, submitted: false, locked: false, warning: '', issued: null, heading: titles[screen] || '' };
}

function initial(capabilityState = 'idle', capabilityError = '') {
  return {
    capabilityState, capabilityError, authorized: false, superAdmin: false, legacy: false,
    tabs: model.tabs, tab: 'members', section: model.tabs[0], query: '', appliedQuery: '',
    rows: [], cursor: '', loading: false, error: '', submitting: false, ...editor()
  };
}

function denied(error) {
  return Boolean(error) && (['FORBIDDEN','OPS_FORBIDDEN','UNAUTHENTICATED'].includes(error.code) || staff.isAccessError(error));
}

function dataset(event) {
  return event && event.currentTarget && event.currentTarget.dataset || {};
}

Page({
  data: initial(),
  onLoad() {
    this._active = true;
    this._skipShow = true;
    this._sequence = 0;
    return this.load();
  },
  onShow() {
    this._active = true;
    if (this._skipShow) { this._skipShow = false; return; }
    return this.load();
  },
  onHide() {
    this._skipShow = false;
    this._active = false;
    this._sequence += 1;
    this._pending = null;
    this.setData(initial());
  },
  onUnload() { this.onHide(); },
  current(sequence) { return this._active && sequence === this._sequence; },
  ready() { return this._active && this.data.authorized && !this.data.submitting; },

  async load() {
    if (!this._active || this.data.submitting) return;
    const sequence = ++this._sequence;
    this._pending = null;
    this.setData(initial('loading'));
    try {
      const capability = await staff.getCapabilities();
      if (!this.current(sequence)) return;
      if (!capability || capability.canUseStaffWorkbench !== true ||
        !['admin', 'super_admin'].includes(capability.role)) return this.revokeAndExit();
      this.setData({ capabilityState:'success', authorized:true, superAdmin:capability.role === 'super_admin' });
      return this.fetchList({ first:true });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit();
      this.setData(initial('error', '权限校验失败，请稍后重试'));
    }
  },

  revokeAndExit() {
    this._sequence += 1;
    this._pending = null;
    const message = '当前账号没有营销管理权限';
    this.setData(initial('error', message));
    notify(message);
    wx.navigateBack({ delta:1, fail:() => wx.switchTab({ url:'/pages/my/my' }) });
  },

  async fetchList({ tab = this.data.tab, query = this.data.appliedQuery, more = false, first = false } = {}) {
    if (!this.ready() || this.data.legacy || (more && (this.data.loading || !this.data.cursor))) return;
    const section = model.tabs.find(item => item.key === tab);
    if (!section) return;
    const sequence = ++this._sequence;
    const cursor = more ? this.data.cursor : '';
    const params = cursor ? { cursor } : {};
    const memberQuery = tab === 'members' ? query.trim() : '';
    if (memberQuery) params.query = memberQuery;
    this._pending = null;
    this.setData({ loading:true, error:'', ...(more ? {} : { ...editor(), tab, section,
      query:memberQuery, appliedQuery:memberQuery, cursor:'', rows:[] }) });
    try {
      const data = await marketing.ops(tab, params);
      if (!this.current(sequence)) return;
      this.setData({ loading:false, ...model.page(tab, data, this.data.rows, cursor) });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit();
      if (first && ['CLUB_DISABLED','FORBIDDEN_ACTION'].includes(error.code)) {
        return this.setData({ legacy:true, loading:false });
      }
      this.setData({ loading:false, error:more ? '未能加载下一页，请重试' : '列表加载失败，请刷新' });
    }
  },

  onTab(event) {
    const { tab } = dataset(event);
    if (this.data.screen !== 'list' || !tab || tab === this.data.tab) return;
    return this.fetchList({ tab, query:'' });
  },
  onSearch() {
    if (this.data.tab !== 'members' || this.data.screen !== 'list') return;
    if (Array.from(this.data.query.trim()).length > 24) return notify('会员昵称最多 24 个字');
    return this.fetchList({ query:this.data.query });
  },
  onClear() { return this.fetchList({ query:'' }); },
  onRefresh() { return this.fetchList(); },
  onMore() { return this.fetchList({ more:true }); },

  onInput(event) {
    if (!this.ready() || this.data.locked || this.data.scanning || !event.detail || typeof event.detail.value !== 'string') return;
    const { field } = dataset(event);
    const { screen, tab, form } = this.data;
    const value = event.detail.value;
    if (screen === 'list' && tab === 'members' && field === 'query') return this.setData({ query:value });
    if (fields[screen] && fields[screen].includes(field)) {
      const next = { ...form, [field]:value };
      if (field === 'benefitCode') next.scanned = false;
      this.setData({ form:next, warning:'' });
    }
  },

  onOption(event) {
    if (!this.ready() || this.data.locked) return;
    const { form, screen } = this.data;
    const patch = {};
    if (screen === 'adjust') patch.subtract = dataset(event).sign === 'minus';
    else if (screen === 'stock' || screen === 'offer') patch.enabled = !form.enabled;
    else return;
    this.setData({ form:{ ...form, ...patch }, warning:'' });
  },

  async openMember(id) {
    const sequence = ++this._sequence;
    this.setData({ ...editor('detail'), loading:true });
    try {
      const data = await marketing.ops('member', { id });
      if (!this.current(sequence)) return;
      if (data.id !== id) throw new Error();
      this.setData({ current:model.detail(data), loading:false });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit();
      this.setData({ loading:false, warning:'会员资料加载失败，请返回列表重试' });
    }
  },

  onOpen(event) {
    if (!this.ready() || this.data.loading || this.data.locked) return;
    const { id, next } = dataset(event);
    const { screen, current, tab, rows, superAdmin, legacy } = this.data;
    if (screen === 'detail' && current) {
      if ((next === 'adjust' && current.active) ||
          (next === 'status' && superAdmin && current.memberStatus !== 'EXPIRED')) this.setData(editor(next, current));
      return;
    }
    if (screen !== 'list') return;
    if (next === 'redeem' || (legacy && next === 'adjust')) return this.setData(editor(next));
    if (legacy) return;
    if (next === 'issue' && tab === 'gifts' && superAdmin && !this.data.error) return this.setData(editor('issue'));
    const row = rows.find(item => item.id === id);
    if (!row) return;
    if (tab === 'members') return this.openMember(row.id);
    if (tab === 'gifts' && (!superAdmin || row.status !== 'ACTIVE')) return;
    this.setData(editor(({ stock:'stock', offers:'offer', gifts:'void' })[tab], row));
  },

  onBack() {
    if (!this.ready() || this.data.screen === 'done') return;
    this._sequence += 1;
    this._pending = null;
    const { screen, current, legacy, locked } = this.data;
    if (!legacy && locked) return this.fetchList();
    if (!legacy && ['status','adjust'].includes(screen)) return this.setData(editor('detail', current));
    this.setData({ ...editor(), loading:false });
  },

  onFinish() {
    if (!this.ready() || this.data.screen !== 'done') return;
    return this.fetchList();
  },

  async onScanBenefit() {
    if (!this.ready() || this.data.screen !== 'redeem' || this.data.locked || this.data.scanning) return;
    if (typeof wx.scanCode !== 'function') return notify('请在微信中扫码，或手动输入权益码');
    const sequence = ++this._sequence;
    this.setData({ scanning:true, warning:'' });
    let scan;
    try {
      scan = await new Promise((resolve, reject) => {
        wx.scanCode({ onlyFromCamera:true, scanType:['qrCode'], success:resolve, fail:reject });
      });
    } catch (error) {
      if (!this.current(sequence)) return;
      const cancelled = /cancel/i.test(error && error.errMsg || '');
      this.setData({ scanning:false, warning:cancelled ? '' : '扫码失败，请检查相机权限或手动输入权益码' });
      return;
    }
    if (!this.current(sequence) || !this.ready() || this.data.screen !== 'redeem') return;
    // 扫描只回填。核销仍需按下确认按钮并核对尾号。
    let benefitCode = '', warning = '';
    try { benefitCode = model.benefitCodeOf(scan && scan.result, true); }
    catch (error) { warning = error.message; }
    this.setData({ scanning:false, warning, form:{ ...this.data.form, benefitCode, scanned:!!benefitCode } });
  },

  onSave() {
    if (!this.ready() || this.data.loading || this.data.scanning || (this.data.locked && !this.data.submitted)) return;
    let job = this._pending;
    if (!job) {
      try { job = model.operation(this.data); }
      catch (error) { return this.setData({ warning:error.message }); }
      if (!['legacy','redeem'].includes(job.action)) job.fields.requestId = staff.createRequestId('ops');
    }
    const sequence = ++this._sequence;
    this.setData({ submitting:true });
    const cancel = () => {
      if (!this.current(sequence)) return;
      this._sequence += 1;
      this.setData({ submitting:false });
    };
    wx.showModal({
      title:this.data.submitted ? '按原请求重试？' : '确认' + this.data.heading + '？',
      content:job.content,
      confirmText:this.data.submitted ? '重试' : '确认',
      success:result => {
        if (!this.current(sequence)) return;
        if (!result.confirm) return cancel();
        return this.submit(job, ++this._sequence);
      },
      fail:cancel
    });
  },

  async submit(job, sequence) {
    const { action, fields:args } = job;
    try {
      let result;
      if (action === 'legacy') result = await marketing.adjustScores(args.targetOpenid, args.delta, args.reason);
      else if (action === 'redeem') result = await marketing.redeemBenefit(args.benefitCode);
      else result = await marketing.ops(action, args);
      if (!this.current(sequence)) return;
      this._pending = null;
      if (action === 'issueGift') {
        const issued = model.issued(result);
        this.setData({ ...editor('done'), issued, submitting:false });
        return;
      }
      this.setData({ ...editor(), submitting:false });
      notify(action === 'legacy' ? '积分已调整，余额 ' + result.remainingScores : action === 'redeem' ? '权益已核销' : '已保存');
      if (!this.data.legacy) return this.fetchList();
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit();
      // 未知结果只允许原参数、原请求号重查。明确冲突需重新读取最新版本。
      const known = error && typeof error.code === 'string' && /^(OPS_|INVALID_|CLUB_|INSUFFICIENT_|BENEFIT_|ADJUST_DISABLED|USER_NOT_FOUND|REQUEST_CONFLICT)/.test(error.code)
        && !/(FAILED|ERROR)$/.test(error.code);
      const conflict = known && /(CONFLICT|STALE|VERSION|NOT_FOUND|DISABLED)/.test(error.code);
      const retry = !known && !!args.requestId;
      this._pending = retry ? job : null;
      const warning = known ? (error.message || '操作未完成') : retry ?
        '操作结果未确认，请按原请求重试，避免重复提交。' : '操作结果未确认，请先核对记录，避免重复操作。';
      this.setData({ submitting:false, warning, locked:!known || conflict, submitted:retry });
    }
  }
});
