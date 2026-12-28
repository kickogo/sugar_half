'use strict';

const service = require('../../services/admin-role');

const MESSAGES = {
  INVALID_INVITE: '邀请码无效，请向邀请人核对',
  INVITE_EXPIRED: '邀请码已过期，请联系管理员重新邀请',
  INVITE_ALREADY_USED: '邀请码已使用或已撤销',
  ALREADY_ADMIN: '当前账号已是管理员，请从个人中心进入运营工作台',
  ROLE_STATE_CONFLICT: '账号权限异常，请联系管理员',
  UNAUTHORIZED: '请先登录微信'
};

function normalize(value) {
  const code = String(value || '').toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z2-9]{20}$/.test(code) ? code : '';
}

Page({
  data: { code: '', submitting: false, success: false, error: '' },

  onLoad(options) {
    this._active = true;
    this._requestSequence = 0;
    const supplied = options && options.code;
    if (!supplied) return;
    let code;
    try { code = normalize(decodeURIComponent(supplied)); } catch { code = ''; }
    this.setData({ code, error: code ? '' : MESSAGES.INVALID_INVITE });
  },

  onShow() { this._active = true; },

  onHide() {
    this._active = false;
    this._requestSequence += 1;
    this.setData({ submitting: false, code: '', error: '' });
  },

  onUnload() { this.onHide(); },

  onInput(event) {
    if (!this._active || this.data.submitting || this.data.success) return;
    this.setData({ code: event.detail.value, error: '' });
  },

  async redeem() {
    if (!this._active || this.data.submitting || this.data.success) return;
    const code = normalize(this.data.code);
    if (!code) return this.setData({ error: '请输入 20 位邀请码' });
    const sequence = ++this._requestSequence;
    this.setData({ submitting: true, error: '' });
    try {
      const result = await service.redeemInvite(code);
      if (!this._active || sequence !== this._requestSequence) return;
      if (!result || result.role !== 'admin') throw new Error('未确认兑换结果');
      this.setData({ submitting: false, success: true, code: '' });
    } catch (error) {
      if (!this._active || sequence !== this._requestSequence) return;
      const message = error && Object.prototype.hasOwnProperty.call(MESSAGES, error.code) ? MESSAGES[error.code] : '';
      this.setData({ submitting: false, error: message || '暂时无法确认兑换结果，请稍后重试' });
    }
  },

  openWorkbench() {
    if (this._active && this.data.success) wx.redirectTo({ url: '/pages/staff-workbench/staff-workbench' });
  }
});
