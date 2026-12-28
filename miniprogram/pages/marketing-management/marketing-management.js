'use strict';

const staff = require('../../services/staff');
const marketing = require('../../services/marketing');

function initial(state = 'idle', error = '') {
  return { capabilityState: state, capabilityError: error, authorized: false, targetOpenid: '', delta: '', reason: '', benefitCode: '', submitting: false };
}

function denied(error) {
  return Boolean(error) && (error.code === 'FORBIDDEN' || error.code === 'UNAUTHENTICATED' || staff.isAccessError(error));
}

Page({
  data: initial(),
  onLoad() { this._active = true; this._sequence = 0; return this.load(); },
  onShow() { this._active = true; if (this.data.capabilityState === 'idle') return this.load(); },
  onHide() { this._active = false; this._sequence += 1; this.setData(initial()); },
  onUnload() { this.onHide(); },
  current(sequence) { return this._active && sequence === this._sequence; },
  async load() {
    const sequence = ++this._sequence;
    this.setData(initial('loading'));
    try {
      const capability = await staff.getCapabilities();
      if (!this.current(sequence)) return;
      if (!capability || capability.canUseStaffWorkbench !== true || !['admin', 'super_admin'].includes(capability.role)) return this.revokeAndExit('当前账号没有营销管理权限');
      this.setData({ capabilityState: 'success', authorized: true });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit('当前账号没有营销管理权限');
      this.setData({ capabilityState: 'error', capabilityError: error.message || '权限校验失败' });
    }
  },
  revokeAndExit(message) {
    this.setData(initial('error', message));
    wx.showToast({ title: message, icon: 'none' });
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
  },
  onInput(event) {
    if (!this.data.authorized || this.data.submitting) return;
    const field = event.currentTarget.dataset.field;
    if (['targetOpenid', 'delta', 'reason', 'benefitCode'].includes(field)) this.setData({ [field]: event.detail.value });
  },
  async adjustScores() {
    if (!this.data.authorized || this.data.submitting) return;
    const targetOpenid = this.data.targetOpenid.trim();
    const delta = Number(this.data.delta);
    const reason = this.data.reason.trim();
    if (!targetOpenid || !Number.isSafeInteger(delta) || delta === 0 || !reason || reason.length > 200) return wx.showToast({ title: '请填写正确的用户 OpenID、积分变动和原因', icon: 'none' });
    const sequence = ++this._sequence;
    this.setData({ submitting: true });
    try {
      const result = await marketing.adjustScores(targetOpenid, delta, reason);
      if (!this.current(sequence)) return;
      this.setData({ submitting: false, delta: '', reason: '' });
      wx.showToast({ title: `积分已调整，余额 ${result.remainingScores}`, icon: 'success' });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit('当前账号没有营销管理权限');
      this.setData({ submitting: false });
      wx.showToast({ title: error.message || '积分调整失败', icon: 'none' });
    }
  },
  async redeemBenefit() {
    if (!this.data.authorized || this.data.submitting) return;
    const benefitCode = this.data.benefitCode.trim();
    if (!benefitCode) return wx.showToast({ title: '请填写会员权益码', icon: 'none' });
    const sequence = ++this._sequence;
    this.setData({ submitting: true });
    try {
      await marketing.redeemBenefit(benefitCode);
      if (!this.current(sequence)) return;
      this.setData({ submitting: false, benefitCode: '' });
      wx.showToast({ title: '权益已核销', icon: 'success' });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit('当前账号没有营销管理权限');
      this.setData({ submitting: false });
      wx.showToast({ title: error.message || '权益核销失败', icon: 'none' });
    }
  }
});
