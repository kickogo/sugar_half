'use strict';

const accountService = require('../../services/account');
const { clearProjectStorage } = require('../../constants/storage-keys');

Page({
  data: {
    settingsState: 'loading',
    settingsError: '',
    authorizationItems: [],
    deactivationState: 'loading',
    deactivationError: '',
    deactivation: null,
    deactivationPending: false,
    submittingDeactivation: false,
    clearingStorage: false
  },

  onLoad: function() {
    this._active = true;
    this._settingsSequence = 0;
    this._deactivationSequence = 0;
    this.loadSettings();
    this.loadDeactivation();
  },

  onUnload: function() {
    this._active = false;
    this._settingsSequence += 1;
    this._deactivationSequence += 1;
  },

  loadSettings: function() {
    const sequence = ++this._settingsSequence;
    this.setData({ settingsState: 'loading', settingsError: '' });
    return new Promise((resolve, reject) => {
      if (typeof wx.getSetting !== 'function') return reject(new Error('当前微信版本不支持授权管理'));
      wx.getSetting({ success: resolve, fail: reject });
    }).then(result => {
      if (!this._active || sequence !== this._settingsSequence) return;
      const authSetting = result && result.authSetting && typeof result.authSetting === 'object'
        ? result.authSetting
        : {};
      const authorizationItems = Object.keys(authSetting).sort().map(scope => ({
        scope,
        authorized: authSetting[scope] === true
      }));
      this.setData({
        settingsState: authorizationItems.length ? 'ready' : 'empty',
        authorizationItems
      });
    }).catch(error => {
      if (!this._active || sequence !== this._settingsSequence) return;
      this.setData({ settingsState: 'error', settingsError: error.message || '授权信息加载失败' });
    });
  },

  loadDeactivation: function() {
    const sequence = ++this._deactivationSequence;
    this.setData({ deactivationState: 'loading', deactivationError: '' });
    return accountService.getDeactivation().then(deactivation => {
      if (!this._active || sequence !== this._deactivationSequence) return;
      this.setData({
        deactivationState: deactivation ? 'ready' : 'empty',
        deactivation,
        deactivationPending: Boolean(deactivation && deactivation.status === 'PENDING')
      });
    }).catch(error => {
      if (!this._active || sequence !== this._deactivationSequence) return;
      this.setData({ deactivationState: 'error', deactivationError: error.message || '注销状态加载失败' });
    });
  },

  onOpenPrivacy: function() {
    if (typeof wx.openPrivacyContract !== 'function') {
      wx.showToast({ title: '当前微信版本不支持查看隐私协议', icon: 'none' });
      return;
    }
    wx.openPrivacyContract({ fail: () => wx.showToast({ title: '隐私协议打开失败', icon: 'none' }) });
  },

  onOpenSetting: function() {
    if (typeof wx.openSetting !== 'function') {
      wx.showToast({ title: '当前微信版本不支持授权设置', icon: 'none' });
      return;
    }
    wx.openSetting({
      success: () => { if (this._active) this.loadSettings(); },
      fail: () => { if (this._active) wx.showToast({ title: '授权设置打开失败', icon: 'none' }); }
    });
  },

  onClearStorage: function() {
    if (this.data.clearingStorage) return;
    this.setData({ clearingStorage: true });
    return clearProjectStorage(wx).then(result => {
      if (!this._active) return;
      this.setData({ clearingStorage: false });
      wx.showToast({
        title: result.failed.length ? '部分本地设置清理失败' : '本地设置已清理',
        icon: 'none'
      });
    }).catch(() => {
      if (!this._active) return;
      this.setData({ clearingStorage: false });
      wx.showToast({ title: '本地设置清理失败', icon: 'none' });
    });
  },

  onRequestDeactivation: function() {
    if (this.data.submittingDeactivation || this.data.deactivationPending) return;
    wx.showModal({
      title: '申请注销账号',
      content: '提交后将进入人工处理流程。V1 不会立即删除账号、订单或积分数据。',
      confirmText: '确认申请',
      confirmColor: '#d9485f',
      success: result => { if (this._active && result.confirm) this.submitDeactivation(); }
    });
  },

  submitDeactivation: function() {
    if (!this._active || this.data.submittingDeactivation) return;
    this.setData({ submittingDeactivation: true });
    return accountService.requestDeactivation().then(deactivation => {
      if (!this._active) return;
      this.setData({
        submittingDeactivation: false,
        deactivationState: 'ready',
        deactivation,
        deactivationPending: deactivation.status === 'PENDING'
      });
      wx.showToast({ title: '注销申请已提交', icon: 'success' });
    }).catch(error => {
      if (!this._active) return;
      this.setData({ submittingDeactivation: false });
      wx.showToast({ title: error.message || '注销申请提交失败', icon: 'none' });
    });
  }
});
