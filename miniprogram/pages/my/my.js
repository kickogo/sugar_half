// pages/my/my.js
const staffService = require('../../services/staff');
const publicContentService = require('../../services/public-content');

Page({
  data: {
    backgroundUrl: '/image/banners/背景.png',
    canUseStaffWorkbench: false,
    staffRoleLabel: '',
    customerServicePhone: '',
    businessHours: '',

    menuItems: [
      { id: 1, name: '订单中心', icon: '📋' },
      { id: 2, name: '购物车', icon: '🛒' },
      { id: 3, name: '收货地址', icon: '📍' },
      { id: 4, name: '个人信息', icon: '👤' },
      { id: 5, name: '账号设置', icon: '⚙️' },
      { id: 6, name: '联系客服', icon: '💬' },
      { id: 7, name: '下单须知', icon: '📖' },
      { id: 8, name: '经营证照公示', icon: '📄' }
    ]
  },

  onLoad: function() {
    this._pageActive = true;
    this._skipFirstShow = true;
    this._staffCapabilitySequence = 0;
    this.loadBackground();
    this.loadStaffCapabilities();
    this.loadPublicOverview();
  },

  onShow: function() {
    this._pageActive = true;
    if (this._skipFirstShow) {
      this._skipFirstShow = false;
      return;
    }
    this.loadStaffCapabilities();
  },

  onHide: function() {
    this.deactivateStaffCapability();
  },

  onUnload: function() {
    this.deactivateStaffCapability();
  },

  deactivateStaffCapability: function() {
    this._pageActive = false;
    this._staffCapabilitySequence += 1;
    this.setData({ canUseStaffWorkbench: false, staffRoleLabel: '' });
  },

  loadStaffCapabilities: function() {
    const sequence = ++this._staffCapabilitySequence;
    this.setData({ canUseStaffWorkbench: false, staffRoleLabel: '' });
    return staffService.getCapabilities().then(capability => {
      if (!this._pageActive || sequence !== this._staffCapabilitySequence) return;
      this.setData({
        canUseStaffWorkbench: capability.canUseStaffWorkbench === true,
        staffRoleLabel: capability.canUseStaffWorkbench
          ? (capability.role === 'admin' ? '管理员' : '员工')
          : ''
      });
    }).catch(() => {
      if (!this._pageActive || sequence !== this._staffCapabilitySequence) return;
      this.setData({ canUseStaffWorkbench: false, staffRoleLabel: '' });
    });
  },

  loadBackground: function() {
    this.setData({ backgroundUrl: '/image/banners/背景.png' });
  },

  loadPublicOverview: function() {
    return publicContentService.overview().then(data => this.setData({
      customerServicePhone: data.customerServicePhone || '', businessHours: data.businessHours || ''
    })).catch(() => this.setData({ customerServicePhone: '', businessHours: '' }));
  },

  onMenuTap: function(e) {
    const id = e.currentTarget.dataset.id;
    const item = this.data.menuItems.find(m => m.id === id);
    switch (id) {
      case 1: wx.navigateTo({ url: '/pages/orders/orders' }); break;
      case 2: wx.switchTab({ url: '/pages/cart/cart' }); break;
      case 3: wx.navigateTo({ url: '/pages/addresses/addresses' }); break;
      case 4: wx.showToast({ title: '个人信息开发中', icon: 'none' }); break;
      case 5: wx.showToast({ title: '账号设置开发中', icon: 'none' }); break;
      case 7: wx.navigateTo({ url: '/pages/order-notice/order-notice' }); break;
      case 8: wx.navigateTo({ url: '/pages/business-licenses/business-licenses' }); break;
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
