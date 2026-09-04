'use strict';

const accountService = require('../../services/account');

const DEFAULT_PROFILE = Object.freeze({ nickName: '微信用户', avatarUrl: '', memberStatus: 'NONE', scores: 0 });

function nickNameLength(value) {
  return Array.from(String(value || '').trim()).length;
}

Page({
  data: {
    state: 'loading',
    error: '',
    profile: { ...DEFAULT_PROFILE },
    avatarPreview: '',
    pendingAvatarPath: '',
    submitting: false
  },

  onLoad: function() {
    this._active = true;
    this._requestSequence = 0;
    this.loadProfile();
  },

  onUnload: function() {
    this._active = false;
    this._requestSequence += 1;
  },

  loadProfile: function() {
    const sequence = ++this._requestSequence;
    this.setData({ state: 'loading', error: '' });
    return accountService.getProfile().then(profile => {
      if (!this._active || sequence !== this._requestSequence) return;
      if (!profile) {
        this.setData({ state: 'empty' });
        return;
      }
      this.setData({ state: 'ready', profile, avatarPreview: profile.avatarUrl, pendingAvatarPath: '' });
    }).catch(error => {
      if (!this._active || sequence !== this._requestSequence) return;
      this.setData({ state: 'error', error: error.message || '个人资料加载失败' });
    });
  },

  onRetry: function() {
    this.loadProfile();
  },

  onNickNameInput: function(event) {
    this.setData({ 'profile.nickName': event.detail.value });
  },

  onChooseAvatar: function(event) {
    const avatarUrl = event.detail && event.detail.avatarUrl;
    if (!avatarUrl) return;
    this.setData({ avatarPreview: avatarUrl, pendingAvatarPath: avatarUrl });
  },

  uploadAvatar: function(localPath) {
    const suffixMatch = String(localPath).match(/\.([a-zA-Z0-9]{1,8})(?:\?|$)/);
    const suffix = suffixMatch ? suffixMatch[1].toLowerCase() : 'jpg';
    const random = Math.random().toString(36).slice(2, 10);
    return new Promise((resolve, reject) => {
      wx.cloud.uploadFile({
        cloudPath: `avatars/${Date.now()}-${random}.${suffix}`,
        filePath: localPath,
        success: resolve,
        fail: reject
      });
    }).then(result => {
      if (!result || typeof result.fileID !== 'string' || !result.fileID.startsWith('cloud://')) {
        throw new Error('头像上传结果无效');
      }
      return result.fileID;
    });
  },

  onSubmit: function() {
    if (this.data.submitting) return;
    const nickName = String(this.data.profile.nickName || '').trim();
    const length = nickNameLength(nickName);
    if (length < 1 || length > 24 || /[\u0000-\u001f\u007f-\u009f]/.test(nickName)) {
      wx.showToast({ title: '昵称需为 1 至 24 个字符', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    const hasNewAvatar = Boolean(this.data.pendingAvatarPath);
    const avatarPromise = hasNewAvatar
      ? this.uploadAvatar(this.data.pendingAvatarPath)
      : Promise.resolve(null);
    return avatarPromise
      .then(avatarUrl => accountService.updateProfile({
        nickName,
        ...(hasNewAvatar ? { avatarUrl } : {})
      }))
      .then(profile => {
        if (!this._active) return;
        this.setData({ profile, avatarPreview: profile.avatarUrl, pendingAvatarPath: '', submitting: false });
        wx.showToast({ title: '保存成功', icon: 'success' });
        setTimeout(() => { if (this._active) wx.navigateBack(); }, 500);
      })
      .catch(error => {
        if (!this._active) return;
        this.setData({ submitting: false });
        wx.showToast({ title: error.message || '保存失败，请重试', icon: 'none' });
      });
  }
});
