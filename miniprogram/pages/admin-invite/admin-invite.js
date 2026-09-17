'use strict';
const service = require('../../services/admin-role');
Page({
  data: { code: '', submitting: false, success: false, error: '' },
  onLoad(options) {
    this._active = true;
    this._requestSequence = 0;
    let code = options && options.code || '';
    try { code = decodeURIComponent(code); } catch (_) { code = ''; }
    this.setData({ code });
  },
  onShow() { this._active = true; },
  onHide() {
    this._active = false;
    this._requestSequence = (this._requestSequence || 0) + 1;
    this.setData({ submitting: false });
  },
  onUnload() {
    this._active = false;
    this._requestSequence = (this._requestSequence || 0) + 1;
  },
  onInput(event) { this.setData({ code: event.detail.value, error: '' }); },
  async redeem() {
    const code = this.data.code.trim(); if (!code || this.data.submitting) return wx.showToast({ title: '请输入邀请码', icon: 'none' });
    const sequence = (this._requestSequence || 0) + 1;
    this._requestSequence = sequence;
    this.setData({ submitting: true, error: '' });
    try {
      await service.redeemInvite(code);
      if (this._active && sequence === this._requestSequence) this.setData({ submitting: false, success: true });
    } catch (error) {
      if (this._active && sequence === this._requestSequence) this.setData({ submitting: false, error: error.message || '兑换失败' });
    }
  },
  openWorkbench() { wx.redirectTo({ url: '/pages/staff-workbench/staff-workbench' }); }
});
