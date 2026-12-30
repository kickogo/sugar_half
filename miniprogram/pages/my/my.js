'use strict';

const { published, navigate } = require('../../utils/decoration');
const { TIERS, membership } = require('../../utils/tiers');
const club = require('../../services/club');
const { availableCoupons } = require('./benefit-summary');
const staffService = require('../../services/staff');
const publicContentService = require('../../services/public-content');
const accountService = require('../../services/account');
const { initialShopContact, shopContactMethods } = require('../../utils/shop-contact');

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
    ...initialShopContact,
    tiers: TIERS,
    currentImage: 0,
    tierExpanded: false,
    tier: TIERS[0],
    member: null,
    clubError: false,
    clubLoading: true,
    available: '—',
    bannerIndex: 0,
    promos: [],
    canUseStaffWorkbench: false,
    operationsRoleLabel: '',
    customerServicePhone: '',
    businessHours: '',
    profile: profileView(DEFAULT_PROFILE),
    profileLoading: true,
    profileError: false,

    menuItems: require('./services-menu')
  },

  async loadSummary() {
    const request = this._summary = {};
    const active = () => this._pageActive && this._summary === request;
    this.setData({ available: '—' });
    try {
      const result = await availableCoupons(active);
      if (active() && result) this.setData({ available: result.available });
    } catch (_) {
      if (active()) this.setData({ available: '查看' });
    }
  },

  async loadMembership() {
    if (!this._pageActive || this._clubRequest) return;
    const request = this._clubRequest = {};
    this.setData({ member: null, clubLoading: true, clubError: false });
    try {
      const member = membership(await club.summary());
      if (this._clubRequest !== request) return;
      const tier = member ? member.tier : TIERS[0];
      this.setData({ member, tier, currentImage: tier.level - 1, clubLoading: false, tierExpanded: false });
    } catch (_) {
      if (this._clubRequest === request) this.setData({ clubError: true, clubLoading: false });
    } finally {
      if (this._clubRequest === request) this._clubRequest = null;
    }
  },

  onDecorationTap(event) {
    if (this._pageActive) navigate(wx, event.currentTarget.dataset.link);
  },

  onBanner(event) {
    const index = event.detail.current;
    if (this.data.promos[index]) this.setData({ bannerIndex: index });
  },

  onTier(event) {
    const index = Number(event.detail && event.detail.current != null
      ? event.detail.current : event.currentTarget.dataset.index);
    // 微信在程序切换 current 时也可能派发 change，只响应用户主动切档。
    if (event.detail && event.detail.source === '') return;
    if (TIERS[index]) this.setData({ currentImage: index, tier: TIERS[index], tierExpanded: true });
  },

  onTierCard(event) {
    if (this.data.tierExpanded && Number(event.currentTarget.dataset.index) === this.data.currentImage) {
      return this.onRights(event);
    }
    this.onTier(event);
  },

  onCollapseTier() {
    const tier = this.data.member ? this.data.member.tier : TIERS[0];
    this.setData({ tier, currentImage: tier.level - 1, tierExpanded: false });
  },

  onRights(event) {
    const focus = event.currentTarget.dataset.focus;
    const section = ['discount', 'points'].includes(focus) ? focus : 'all';
    wx.navigateTo({ url: '/pages/member-center/member-center?view=rights&level=' + this.data.tier.level + '&focus=' + section });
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
    const { slots } = published(wx);
    const promos = ['myCollection', 'myStories', 'myRewards']
      .filter(key => slots[key].visible)
      .map(key => ({ ...slots[key], id: key }));
    const previous = this.data.promos[this.data.bannerIndex];
    const index = previous ? promos.findIndex(item => item.id === previous.id) : 0;
    this.setData({ promos, bannerIndex: Math.max(0, index) });
    this.loadProfileSummary();
    this.loadMembership();
    this.loadSummary();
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
    this.closeShopContact();
    this._summary = null;
    this._clubRequest = null;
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
        canUseStaffWorkbench: capability.canUseStaffWorkbench === true && ['admin', 'super_admin'].includes(capability.role),
        operationsRoleLabel: capability.canUseStaffWorkbench && capability.role === 'super_admin' ? '超级管理员' : (capability.canUseStaffWorkbench && capability.role === 'admin' ? '管理员' : '')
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
      case '3': wx.navigateTo({ url: '/pages/addresses/addresses' }); break;
      case '4': wx.navigateTo({ url: '/pages/profile/profile' }); break;
      case '5': wx.navigateTo({ url: '/pages/account-settings/account-settings' }); break;
      case '7': wx.navigateTo({ url: '/pages/order-notice/order-notice' }); break;
      case '10': this.onScoresTap(); break;
      case '11': wx.navigateTo({ url: '/pages/scores/scores?view=ledger' }); break;
      case '12': wx.navigateTo({ url: '/pages/scores/scores?view=benefits' }); break;
      case '13': wx.navigateTo({ url: '/pages/scores/scores?view=records' }); break;
      case '14': wx.switchTab({ url: '/pages/member-code/member-code' }); break;
      case '15': wx.navigateTo({ url: '/pages/collection/collection' }); break;
      case '16': wx.navigateTo({ url: '/pages/gifts/gifts?view=cards' }); break;
      case '17': // 兼容已缓存的服务格编号，任务中心已由兑换记录取代。
        wx.navigateTo({ url: '/pages/scores/scores?view=records' }); break;
      case '18': wx.navigateTo({ url: '/pages/gifts/gifts?view=promo' }); break;
      case '19': wx.navigateTo({ url: '/pages/member-center/member-center?view=cards' }); break;
      case '20': wx.navigateTo({ url: '/pages/member-center/member-center?view=balance' }); break;
      case '21': wx.navigateTo({ url: '/pages/stories/stories' }); break;
      case '22': wx.navigateTo({ url: '/pages/gifts/gifts?view=welcome' }); break;
      case '23': wx.navigateTo({ url: '/pages/gifts/gifts?view=redeem' }); break;
      case '8': wx.navigateTo({ url: '/pages/business-licenses/business-licenses' }); break;
    }
  },

  onPhoneTap: function() {
    if (this.data.customerServicePhone) wx.makePhoneCall({ phoneNumber: this.data.customerServicePhone });
  },
  onOpenCollection() { wx.navigateTo({ url: '/pages/collection/collection' }); },
  onScores() { wx.navigateTo({ url: '/pages/scores/scores' }); },

  onScoresTap: function() {
    wx.navigateTo({ url: '/pages/scores/scores' });
  },

  onStaffWorkbenchTap: function() {
    if (!this.data.canUseStaffWorkbench) return;
    wx.navigateTo({ url: '/pages/staff-workbench/staff-workbench' });
  },
  ...shopContactMethods
});
