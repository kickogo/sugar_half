'use strict';

const service = require('../../services/admin-role');
const staff = require('../../services/staff');

Page({
  data: { loading: true, error: '', admins: [], invites: [], displayName: '', creating: false, mutating: false, createdCode: '' },
  onLoad() { this._active = true; this._requestSequence = 0; this.load(); },
  onShow() { const returning = this._active === false; this._active = true; if (returning) this.load(); },
  onHide() {
    this._active = false;
    this._requestSequence = (this._requestSequence || 0) + 1;
    this.setData({ loading: true, error: '', admins: [], invites: [], displayName: '', creating: false, mutating: false, createdCode: '' });
  },
  onUnload() {
    this._active = false;
    this._requestSequence = (this._requestSequence || 0) + 1;
  },
  async load() {
    const sequence = (this._requestSequence || 0) + 1;
    this._requestSequence = sequence;
    this.setData({ loading: true, error: '' });
    try {
      const capabilities = await staff.getCapabilities();
      if (!capabilities.canUseStaffWorkbench) throw new Error('你没有管理员权限');
      const [adminData, inviteData] = await Promise.all([service.listAdmins(), service.listInvites()]);
      if (!this._active || sequence !== this._requestSequence) return;
      this.setData({ loading: false, admins: adminData.admins || [], invites: inviteData.invites || [] });
    } catch (error) {
      if (this._active && sequence === this._requestSequence) this.setData({ loading: false, error: error.message || '加载失败', admins: [], invites: [] });
    }
  },
  onNameInput(event) { this.setData({ displayName: event.detail.value }); },
  async createInvite() {
    const displayName = this.data.displayName.trim(); if (!displayName || this.data.creating) return wx.showToast({ title: '请填写管理员名称', icon: 'none' });
    const sequence = (this._requestSequence || 0) + 1;
    this._requestSequence = sequence;
    this.setData({ creating: true });
    try {
      const data = await service.createInvite(displayName);
      if (!this._active || sequence !== this._requestSequence) return;
      this.setData({ creating: false, displayName: '', createdCode: data.code });
      await this.load();
    } catch (error) {
      if (this._active && sequence === this._requestSequence) { this.setData({ creating: false }); wx.showToast({ title: error.message || '创建失败', icon: 'none' }); }
    }
  },
  copyCode() { if (this.data.createdCode) wx.setClipboardData({ data: this.data.createdCode }); },
  onShareAppMessage() {
    return this.data.createdCode
      ? { title: '邀请你成为甜序管理员', path: `/pages/admin-invite/admin-invite?code=${encodeURIComponent(this.data.createdCode)}` }
      : { title: '甜序运营工作台', path: '/pages/staff-workbench/staff-workbench' };
  },
  closeCode() { this.setData({ createdCode: '' }); },
  revokeInvite(event) {
    const invite = this.data.invites.find(item => item.id === event.currentTarget.dataset.id); if (!invite) return;
    wx.showModal({ title: '撤销邀请？', content: '撤销后该邀请码立即失效。', success: async result => {
      if (!result.confirm || !this._active || this.data.mutating) return;
      const sequence = (this._requestSequence || 0) + 1;
      this._requestSequence = sequence;
      this.setData({ mutating: true });
      try {
        await service.revokeInvite(invite.id, invite.version);
        if (!this._active || sequence !== this._requestSequence) return;
        wx.showToast({ title: '邀请已撤销', icon: 'success' });
        this.setData({ mutating: false }); this.load();
      } catch (error) {
        if (!this._active || sequence !== this._requestSequence) return;
        wx.showToast({ title: error.message || '撤销失败', icon: 'none' });
        this.setData({ mutating: false }); this.load();
      }
    } });
  },
  revokeAdmin(event) {
    const target = this.data.admins.find(item => item.id === event.currentTarget.dataset.id); if (!target || target.isCurrent) return;
    wx.showModal({ title: `撤销 ${target.displayName}？`, content: '请输入撤销原因。该账号将立即失去全部运营权限。', editable: true, placeholderText: '必填，最多120字', success: result => {
      if (!result.confirm) return; const reason = (result.content || '').trim();
      if (!reason) return wx.showToast({ title: '请填写撤销原因', icon: 'none' });
      wx.showModal({ title: '再次确认', content: '此操作立即生效，确定继续？', confirmColor: '#b42318', success: async finalResult => {
        if (!finalResult.confirm || !this._active || this.data.mutating) return;
        const sequence = (this._requestSequence || 0) + 1;
        this._requestSequence = sequence;
        this.setData({ mutating: true });
        try {
          await service.revokeAdmin(target.id, reason, target.version);
          if (!this._active || sequence !== this._requestSequence) return;
          wx.showToast({ title: '权限已撤销', icon: 'success' });
          this.setData({ mutating: false }); this.load();
        } catch (error) {
          if (!this._active || sequence !== this._requestSequence) return;
          wx.showToast({ title: error.message || '撤销失败', icon: 'none' });
          this.setData({ mutating: false }); this.load();
        }
      } });
    } });
  }
});
