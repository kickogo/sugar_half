'use strict';

const club = require('../../services/club');
const { membership } = require('../../utils/tiers');
const storage = require('../../services/storage');
const accountService = require('../../services/account');
const { initialShopContact, shopContactMethods } = require('../../utils/shop-contact');

const DEFAULT_PROFILE = Object.freeze({
  nickName: '微信用户', avatarUrl: '', memberStatus: 'NONE', scores: 0, phoneMasked: '',
  gender: '', birthday: '', birthdayCalendar: 'solar', region: '', recommendations: false
});

const MEMBER_LABELS = { NONE: '普通用户', ACTIVE: '会员', SUSPENDED: '会员已暂停', EXPIRED: '会员已到期' };
const GENDERS = ['未选择', '女', '男'];
const BIRTHDAY_MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);
const LUNAR_MONTHS = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];
const BIRTHDAY_DAYS = Array.from({ length: 31 }, (_, index) => index + 1);
const LUNAR_DAYS = Array.from({ length: 30 }, (_, index) => index + 1);
const BIRTHDAY_YEARS = Array.from({ length: new Date().getFullYear() - 1899 }, (_, index) => new Date().getFullYear() - index);

function birthdayParts(profile) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(profile.birthday || '');
  const birthdayCalendar = profile.birthdayCalendar === 'lunar' ? 'lunar' : 'solar';
  const year = match ? Number(match[1]) : null;
  const month = match ? Number(match[2]) : null;
  const day = match ? Number(match[3]) : null;
  const birthdayMaxDay = month && birthdayCalendar === 'solar'
    ? new Date(year, month, 0).getDate()
    : (birthdayCalendar === 'lunar' ? 30 : 31);
  return {
    birthdayCalendar,
    genderIndex: GENDERS.indexOf(profile.gender === 'male' ? '男' : profile.gender === 'female' ? '女' : '未选择'),
    birthdayYearIndex: year ? Math.max(0, BIRTHDAY_YEARS.indexOf(year)) : 0,
    birthdayYear: year || '',
    birthdayMonthIndex: month ? month - 1 : 0,
    birthdayDayIndex: day ? day - 1 : 0,
    birthdayDay: day || 1,
    birthdayText: match ? year + '年' + month + '月' + day + '日' : '请选择',
    birthdayMaxDay,
    birthdayDays: birthdayCalendar === 'lunar' ? LUNAR_DAYS : BIRTHDAY_DAYS.slice(0, birthdayMaxDay),
    genderOptions: GENDERS,
    birthdayYears: BIRTHDAY_YEARS,
    birthdayMonths: birthdayCalendar === 'lunar' ? LUNAR_MONTHS : BIRTHDAY_MONTHS.map(value => value + '月'),
    birthdayDaysLabel: birthdayCalendar === 'lunar' ? LUNAR_DAYS : BIRTHDAY_DAYS.slice(0, birthdayMaxDay)
  };
}

function nickNameView(value) {
  const characters = Array.from(String(value || '').trim());
  return { nickNameLength: characters.length, initial: characters[0] || '甜' };
}

function profileView(profile) {
  profile = { ...DEFAULT_PROFILE, ...(profile || {}) };
  return {
    profile,
    ...nickNameView(profile.nickName),
    ...birthdayParts(profile),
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
    submitting: false,
    bindingPhone: false,
    ...initialShopContact
  },

  onLoad: function() {
    this._active = true;
    this._requestSequence = 0;
    this._phoneSequence = 0;
    return this.loadProfile();
  },

  onUnload: function() {
    this._active = false;
    this._requestSequence += 1;
    clearTimeout(this._backTimer);
    this.closeShopContact();
  },

  onHide: function() {
    this.closeShopContact();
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

  onGenderChange(event) {
    if (!this.canEdit()) return;
    const index = Number(event.detail && event.detail.value);
    if (!Number.isInteger(index) || index < 0 || index >= GENDERS.length) return;
    const gender = index === 1 ? 'female' : index === 2 ? 'male' : '';
    this.setData({ 'profile.gender': gender, genderIndex: index });
  },

  onBirthdayCalendar(event) {
    if (!this.canEdit()) return;
    const birthdayCalendar = event.currentTarget.dataset.calendar;
    if (!['solar', 'lunar'].includes(birthdayCalendar)) return;
    const month = Number(String(this.data.profile.birthday || '').slice(5, 7)) || 1;
    const day = Number(String(this.data.profile.birthday || '').slice(8, 10)) || 1;
    const year = Number(String(this.data.profile.birthday || '').slice(0, 4)) || BIRTHDAY_YEARS[0];
    const limit = birthdayCalendar === 'lunar'
      ? 30 : new Date(year, month, 0).getDate();
    const safeDay = Math.min(day, limit);
    const birthday = this.data.profile.birthday
      ? year + '-' + String(month).padStart(2, '0') + '-' + String(safeDay).padStart(2, '0')
      : '';
    const profile = { ...this.data.profile, birthdayCalendar, birthday };
    this.setData({ profile, ...birthdayParts(profile) });
  },

  onBirthdayPick(event) {
    if (!this.canEdit()) return;
    const { field } = event.currentTarget.dataset;
    const index = Number(event.detail && event.detail.value);
    let year = Number(String(this.data.profile.birthday || '').slice(0, 4)) || BIRTHDAY_YEARS[0];
    let month = Number(String(this.data.profile.birthday || '').slice(5, 7)) || 1;
    let day = Number(String(this.data.profile.birthday || '').slice(8, 10)) || 1;
    if (field === 'year' && BIRTHDAY_YEARS[index]) year = BIRTHDAY_YEARS[index];
    else if (field === 'month' && Number.isInteger(index) && index >= 0 && index < 12) month = index + 1;
    else if (field === 'day' && Number.isInteger(index) && index >= 0 && index < 31) day = index + 1;
    else return;
    const birthdayCalendar = this.data.birthdayCalendar;
    const limit = birthdayCalendar === 'lunar' ? 30 : new Date(year, month, 0).getDate();
    day = Math.min(day, limit);
    const birthday = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
    const profile = { ...this.data.profile, birthday, birthdayCalendar };
    this.setData({ profile, ...birthdayParts(profile) });
  },

  onClearBirthday() {
    if (!this.canEdit()) return;
    const profile = { ...this.data.profile, birthday: '', birthdayCalendar: this.data.birthdayCalendar };
    this.setData({ profile, ...birthdayParts(profile) });
  },

  onRegionInput(event) {
    if (!this.canEdit()) return;
    this.setData({ 'profile.region': event.detail.value });
  },

  onRecommendations(event) {
    if (!this.canEdit()) return;
    this.setData({ 'profile.recommendations': event.detail.value === true });
  },

  async onGetPhoneNumber(event) {
    if (!this.canEdit() || this.data.bindingPhone) return;
    const code = event && event.detail && event.detail.code;
    if (event && event.detail && event.detail.errMsg && !code) return;
    if (typeof code !== 'string' || !code.trim()) {
      wx.showToast({ title: '微信未授权手机号，请重试', icon: 'none' });
      return;
    }
    const sequence = ++this._phoneSequence;
    this.setData({ bindingPhone: true });
    try {
      const profile = await accountService.bindPhone(code);
      if (!this._active || sequence !== this._phoneSequence) return;
      this.setData({ profile: { ...this.data.profile, phoneMasked: profile.phoneMasked || '' } });
      wx.showToast({ title: '手机号已更新', icon: 'success' });
    } catch (error) {
      if (!this._active || sequence !== this._phoneSequence) return;
      wx.showToast({ title: error.message || '手机号更新失败，请重试', icon: 'none' });
    } finally {
      if (this._active && sequence === this._phoneSequence) this.setData({ bindingPhone: false });
    }
  },

  onNickNameInput: function(event) {
    if (!this.canEdit()) return;
    const nickName = event.detail.value;
    this.setData({ 'profile.nickName': nickName, ...nickNameView(nickName) });
  },

  ...shopContactMethods,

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
    const gender = this.data.profile.gender;
    const birthday = this.data.profile.birthday;
    const birthdayCalendar = this.data.birthdayCalendar;
    const region = String(this.data.profile.region || '').trim();
    const recommendations = this.data.profile.recommendations === true;
    return avatarPromise
      .then(avatarUrl => {
        if (!this._active) return;
        return accountService.updateProfile({
          nickName, gender, birthday, birthdayCalendar, region, recommendations,
          ...(hasNewAvatar ? { avatarUrl } : {})
        });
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
