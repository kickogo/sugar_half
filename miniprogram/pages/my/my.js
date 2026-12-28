// pages/my/my.js
const staffService = require('../../services/staff');
const publicContentService = require('../../services/public-content');
const accountService = require('../../services/account');

const DEFAULT_PROFILE = Object.freeze({ nickName: '微信用户', avatarUrl: '', memberStatus: 'NONE', scores: 0 });

function profileView(profile) {
  const nickName = profile.nickName || DEFAULT_PROFILE.nickName;
  const statusLabels = { NONE: '普通用户', ACTIVE: '会员', SUSPENDED: '会员已暂停', EXPIRED: '会员已到期' };
  return {
    ...profile,
    nickName,
    initial: Array.from(nickName)[0] || '甜',
    memberStatusText: statusLabels[profile.memberStatus] || statusLabels.NONE
  };
}

Page({
  data: {
    backgroundUrl: '/image/banners/背景.jpg',
    canUseStaffWorkbench: false,
    operationsRoleLabel: '',
    customerServicePhone: '',
    businessHours: '',
    profile: profileView(DEFAULT_PROFILE),
    profileLoading: true,
    profileError: false,

    quickItems: [
      { id: 1, name: '订单中心' },
      { id: 2, name: '购物车' },
      { id: 3, name: '收货地址' }
    ],
    menuItems: [
      { id: 4, name: '个人信息' },
      { id: 5, name: '账号设置' },
      { id: 6, name: '联系客服' },
      { id: 7, name: '下单须知' },
      { id: 8, name: '经营证照公示' }
    ]
  },

  onLoad: function() {
    this._pageActive = true;
    this._skipFirstShow = true;
    this._staffCapabilitySequence = 0;
    this._profileSequence = 0;
    this._overviewSequence = 0;
    this.loadStaffCapabilities();
    this.loadPublicOverview();
  },

  onShow: function() {
    this._pageActive = true;
    this.loadProfileSummary();
    if (this._skipFirstShow) {
      this._skipFirstShow = false;
      return;
    }
    this.loadStaffCapabilities();
    this.loadPublicOverview();
  },

  onHide: function() {
    this.deactivatePage();
  },

  onUnload: function() {
    this.deactivatePage();
  },

  deactivatePage: function() {
    this._pageActive = false;
    this._staffCapabilitySequence += 1;
    this._profileSequence += 1;
    this._overviewSequence += 1;
    this.setData({ canUseStaffWorkbench: false, operationsRoleLabel: '' });
  },

  loadStaffCapabilities: function() {
    const sequence = ++this._staffCapabilitySequence;
    this.setData({ canUseStaffWorkbench: false, operationsRoleLabel: '' });
    return staffService.getCapabilities().then(capability => {
      if (!this._pageActive || sequence !== this._staffCapabilitySequence) return;
      this.setData({
        canUseStaffWorkbench: capability.canUseStaffWorkbench === true && capability.role === 'admin',
        operationsRoleLabel: capability.canUseStaffWorkbench && capability.role === 'admin' ? '管理员' : ''
      });
    }).catch(() => {
      if (!this._pageActive || sequence !== this._staffCapabilitySequence) return;
      this.setData({ canUseStaffWorkbench: false, operationsRoleLabel: '' });
    });
  },

  loadProfileSummary: function() {
    if (!this._pageActive) return;
    const sequence = ++this._profileSequence;
    this.setData({ profileLoading: true, profileError: false });
    return accountService.getProfile().then(profile => {
      if (!this._pageActive || sequence !== this._profileSequence) return;
      this.setData({ profile: profileView(profile), profileLoading: false });
    }).catch(() => {
      if (!this._pageActive || sequence !== this._profileSequence) return;
      // Do not present a stale personal profile as current after a failed refresh.
      this.setData({ profile: profileView(DEFAULT_PROFILE), profileLoading: false, profileError: true });
    });
  },

  onAvatarError: function(e) {
    const { profile } = this.data;
    const dataset = e && e.currentTarget && e.currentTarget.dataset;
    if (!this._pageActive || !profile.avatarUrl || !dataset || dataset.url !== profile.avatarUrl) return;
    this.setData({ profile: { ...profile, avatarUrl: '' } });
  },

  loadPublicOverview: function() {
    if (!this._pageActive) return;
    const sequence = ++this._overviewSequence;
    return publicContentService.overview().then(data => {
      if (!this._pageActive || sequence !== this._overviewSequence) return;
      this.setData({
        customerServicePhone: data.customerServicePhone || '', businessHours: data.businessHours || ''
      });
    }).catch(() => {
      if (!this._pageActive || sequence !== this._overviewSequence) return;
      this.setData({ customerServicePhone: '', businessHours: '' });
    });
  },

  onMenuTap: function(e) {
    const dataset = e && e.currentTarget && e.currentTarget.dataset;
    const id = dataset && dataset.id;
    switch (String(id)) {
      case '1': wx.navigateTo({ url: '/pages/orders/orders' }); break;
      case '2': wx.switchTab({ url: '/pages/cart/cart' }); break;
      case '3': wx.navigateTo({ url: '/pages/addresses/addresses' }); break;
      case '4': wx.navigateTo({ url: '/pages/profile/profile' }); break;
      case '5': wx.navigateTo({ url: '/pages/account-settings/account-settings' }); break;
      case '7': wx.navigateTo({ url: '/pages/order-notice/order-notice' }); break;
      case '8': wx.navigateTo({ url: '/pages/business-licenses/business-licenses' }); break;
    }
  },

  onPhoneTap: function() {
    if (this.data.customerServicePhone) wx.makePhoneCall({ phoneNumber: this.data.customerServicePhone });
  },

  onScoresTap: function() {
    wx.switchTab({ url: '/pages/scores/scores' });
  },

  onStaffWorkbenchTap: function() {
    if (!this.data.canUseStaffWorkbench) return;
    wx.navigateTo({ url: '/pages/staff-workbench/staff-workbench' });
  }
});
