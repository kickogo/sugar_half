'use strict';

const accountService = require('../../services/account');

const DEFAULT_PROFILE = Object.freeze({ nickName: '微信用户', avatarUrl: '', memberStatus: 'NONE', scores: 0 });

const MEMBER_LABELS = { NONE: '普通用户', ACTIVE: '会员', SUSPENDED: '会员已暂停', EXPIRED: '会员已到期' };

function nickNameView(value) {
  const characters = Array.from(String(value || '').trim());
  return { nickNameLength: characters.length, initial: characters[0] || '甜' };
}

function profileView(profile) {
  return {
    profile,
    ...nickNameView(profile.nickName),
    memberStatusText: MEMBER_LABELS[profile.memberStatus] || MEMBER_LABELS.NONE,
    avatarPreview: profile.avatarUrl,
    pendingAvatarPath: ''
  };
}

Page({
  data: {
    state: 'loading',
    error: '',
    ...profileView({ ...DEFAULT_PROFILE }),
    submitting: false
  },

  onLoad: function() {
    this._active = true;
    this._requestSequence = 0;
    return this.loadProfile();
  },

  onUnload: function() {
    this._active = false;
    this._requestSequence += 1;
    clearTimeout(this._backTimer);
  },

  loadProfile: function() {
    if (!this._active || this.data.submitting) return;
    const sequence = ++this._requestSequence;
    this.setData({ state: 'loading', error: '' });
    return accountService.getProfile().then(profile => {
      if (!this._active || sequence !== this._requestSequence) return;
      if (!profile) {
        this.setData({ state: 'empty' });
        return;
      }
      this._savedAvatar = profile.avatarUrl;
      this.setData({ state: 'ready', ...profileView(profile) });
    }).catch(error => {
      if (!this._active || sequence !== this._requestSequence) return;
      this.setData({ state: 'error', error: error.message || '个人资料加载失败' });
    });
  },

  onRetry: function() {
    return this.loadProfile();
  },

  canEdit: function() {
    return this._active && this.data.state === 'ready' && !this.data.submitting;
  },

  onNickNameInput: function(event) {
    if (!this.canEdit()) return;
    const nickName = event.detail.value;
    this.setData({ 'profile.nickName': nickName, ...nickNameView(nickName) });
  },

  onChooseAvatar: function(event) {
    const avatarUrl = event.detail && event.detail.avatarUrl;
    if (!this.canEdit() || !avatarUrl) return;
    this.setData({ avatarPreview: avatarUrl, pendingAvatarPath: avatarUrl });
  },

  onResetAvatar: function() {
    if (!this.canEdit() || !this.data.pendingAvatarPath) return;
    this.setData({ avatarPreview: this._savedAvatar, pendingAvatarPath: '' });
  },

  onAvatarError: function(event) {
    const dataset = event && event.currentTarget && event.currentTarget.dataset;
    if (!this.canEdit() || !this.data.avatarPreview || !dataset || dataset.url !== this.data.avatarPreview) return;
    if (this.data.pendingAvatarPath) {
      this.onResetAvatar();
      wx.showToast({ title: '头像无法预览，请重新选择', icon: 'none' });
      return;
    }
    this._savedAvatar = '';
    this.setData({ avatarPreview: '' });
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
        fail: () => reject(new Error('头像上传失败，请重试'))
      });
    }).then(result => {
      if (!result || typeof result.fileID !== 'string' || !result.fileID.startsWith('cloud://')) {
        throw new Error('头像上传结果无效');
      }
      return result.fileID;
    });
  },

  onSubmit: function() {
    if (!this.canEdit()) return;
    const nickName = String(this.data.profile.nickName || '').trim();
    const length = nickNameView(nickName).nickNameLength;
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
      .then(avatarUrl => {
        if (!this._active) return;
        return accountService.updateProfile({ nickName, ...(hasNewAvatar ? { avatarUrl } : {}) });
      })
      .then(profile => {
        if (!this._active) return;
        this._savedAvatar = profile.avatarUrl;
        this.setData(profileView(profile));
        wx.showToast({ title: '保存成功', icon: 'success' });
        this._backTimer = setTimeout(() => {
          if (!this._active) return;
          wx.navigateBack({
            fail: () => { if (this._active) this.setData({ submitting: false }); }
          });
        }, 500);
      })
      .catch(error => {
        if (!this._active) return;
        this.setData({ submitting: false });
        wx.showToast({ title: error.message || '保存失败，请重试', icon: 'none' });
      });
  }
});
