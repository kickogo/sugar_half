'use strict';

const club = require('../../services/club');
const { membership } = require('../../utils/tiers');
const storage = require('../../services/storage');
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
    member: null, memberError: false,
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
    this.setData({ state: 'loading', error: '', member: null, memberError: false });
    // 资料接口中的历史余额可能尚未扣除到期积分，优先显示会员服务的可用余额。
    club.summary().then(data => {
      if (this._active && sequence === this._requestSequence) this.setData({ member: membership(data) });
    }).catch(() => {
      if (this._active && sequence === this._requestSequence) this.setData({ memberError:true });
    });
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

  onAddresses() {
    if (this.canEdit()) wx.navigateTo({ url: '/pages/addresses/addresses' });
  },

  onAccountSettings() {
    if (this.canEdit()) wx.navigateTo({ url: '/pages/account-settings/account-settings' });
  },

  onUnavailable(event) {
    if (!this.canEdit()) return;
    const field = event.currentTarget.dataset.field;
    const info = {
      phone: '会员手机号绑定暂未开放。配送联系电话可在收货地址中修改。',
      gender: '性别设置暂未开放，当前无需填写。',
      birthday: '公历和农历生日设置暂未开放，当前无需填写。',
      region: '个人地区设置暂未开放。收货地区可在收货地址中修改。',
      recommendations: '个性化推荐设置暂未开放。'
    };
    if (!Object.prototype.hasOwnProperty.call(info, field)) return;
    const addressField = field === 'phone' || field === 'region';
    wx.showModal({
      title: '个人资料', content: info[field], showCancel: addressField,
      confirmText: addressField ? '管理地址' : '知道了',
      success: result => { if (addressField && result.confirm) this.onAddresses(); }
    });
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
      ? storage.uploadImage(wx, 'avatars', this.data.pendingAvatarPath)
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
