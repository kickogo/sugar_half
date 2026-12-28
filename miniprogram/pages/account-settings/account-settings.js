'use strict';

const accountService = require('../../services/account');
const { clearProjectStorage } = require('../../constants/storage-keys');

const AUTHORIZATION_LABELS = {
  'scope.userInfo': '用户信息',
  'scope.userLocation': '精确位置',
  'scope.userFuzzyLocation': '模糊位置',
  'scope.userLocationBackground': '后台定位',
  'scope.address': '收货地址',
  'scope.invoiceTitle': '发票抬头',
  'scope.invoice': '发票',
  'scope.werun': '微信运动',
  'scope.record': '麦克风',
  'scope.writePhotosAlbum': '保存到相册',
  'scope.camera': '摄像头',
  'scope.bluetooth': '蓝牙',
  'scope.addPhoneContact': '添加联系人',
  'scope.addPhoneCalendar': '添加日历事项'
};
const DEACTIVATION_LABELS = { PENDING: '待审核', PROCESSING: '处理中', COMPLETED: '已完成', REJECTED: '未通过' };

function deactivationView(deactivation) {
  const status = deactivation && deactivation.status;
  return {
    deactivation,
    deactivationState: deactivation ? 'ready' : 'empty',
    deactivationStatusText: DEACTIVATION_LABELS[status] || '',
    deactivationPending: status === 'PENDING' || status === 'PROCESSING'
  };
}

Page({
  data: {
    settingsState: 'loading',
    settingsError: '',
    authorizationItems: [],
    deactivationState: 'loading',
    deactivationError: '',
    deactivation: null,
    deactivationStatusText: '',
    deactivationPending: false,
    submittingDeactivation: false,
    clearingStorage: false,
    showAuth: false,
    sections: [
      { id: 'profile', rows: [{ key: 'mobile', title: '更换手机号' }] },
      { id: 'login', rows: [{ key: 'password', title: '登录密码' }, { key: 'devices', title: '登录设备管理' }] },
      { id: 'security', rows: [{ key: 'security', title: '安全中心' }] },
      { id: 'rules', rows: [{ key: 'auth', title: '授权管理' }, { key: 'rules', title: '协议与规则' }] },
      { id: 'privacy', rows: [{ key: 'privacy', title: '个人信息收集清单' }, { key: 'sharing', title: '第三方信息数据共享清单' }] }
    ]
  },

  onSection(event) {
    if (!this._active) return;
    const key = event.currentTarget.dataset.key;
    if (key === 'auth') {
      const showAuth = !this.data.showAuth;
      this.setData({ showAuth });
      if (showAuth) return this.loadSettings();
      return;
    }
    if (key === 'privacy' || key === 'sharing') return this.onOpenPrivacy();
    if (key === 'rules') {
      wx.navigateTo({ url: '/pages/order-notice/order-notice' });
      return;
    }
    const messages = {
      mobile: '会员手机绑定暂未开放。若需修改配送联系电话，请编辑收货地址。',
      password: '本小程序使用微信身份，无需单独设置登录密码。微信密码请在微信的「设置 → 账号与安全」中管理。',
      devices: '请打开微信，在「我 → 设置 → 账号与安全 → 登录过的设备」中管理设备。',
      security: '请在微信的「设置 → 账号与安全」中检查登录安全。小程序的权限可在授权管理中查看。'
    };
    if (!Object.prototype.hasOwnProperty.call(messages, key)) return;
    const redirect = key === 'mobile' || key === 'security';
    wx.showModal({
      title: '账号与安全',
      content: messages[key],
      showCancel: redirect,
      confirmText: key === 'mobile' ? '收货地址' : key === 'security' ? '授权设置' : '知道了',
      success: result => {
        if (!this._active || !result.confirm) return;
        if (key === 'mobile') wx.navigateTo({ url: '/pages/addresses/addresses' });
        if (key === 'security') this.onOpenSetting();
      }
    });
  },

  onLoad: function() {
    this._active = true;
    this._settingsSequence = 0;
    this._deactivationSequence = 0;
    return Promise.all([this.loadSettings(), this.loadDeactivation()]);
  },

  onUnload: function() {
    this._active = false;
    this._settingsSequence += 1;
    this._deactivationSequence += 1;
    this._deactivationPrompt = null;
  },

  loadSettings: function() {
    if (!this._active) return;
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
        label: AUTHORIZATION_LABELS[scope] || scope,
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
    if (!this._active || this.data.submittingDeactivation) return;
    this._deactivationPrompt = null;
    const sequence = ++this._deactivationSequence;
    this.setData({ deactivationState: 'loading', deactivationError: '' });
    return accountService.getDeactivation().then(deactivation => {
      if (!this._active || sequence !== this._deactivationSequence) return;
      this.setData(deactivationView(deactivation));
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
    wx.openPrivacyContract({
      fail: () => { if (this._active) wx.showToast({ title: '隐私协议打开失败', icon: 'none' }); }
    });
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
    if (!this._active || this.data.clearingStorage) return;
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

  canRequestDeactivation: function() {
    return this._active && this.data.deactivationState === 'empty' && !this.data.submittingDeactivation;
  },

  onRequestDeactivation: function() {
    if (!this.canRequestDeactivation() || this._deactivationPrompt) return;
    const prompt = {};
    this._deactivationPrompt = prompt;
    wx.showModal({
      title: '申请注销账号',
      content: '提交后将由工作人员审核。账号、订单和积分不会立即删除。确定提交申请吗？',
      confirmText: '确认申请',
      confirmColor: '#761f26',
      success: result => {
        if (this._deactivationPrompt !== prompt) return;
        this._deactivationPrompt = null;
        if (result.confirm && this.canRequestDeactivation()) return this.submitDeactivation();
      },
      fail: () => {
        if (this._deactivationPrompt !== prompt) return;
        this._deactivationPrompt = null;
        if (this._active) wx.showToast({ title: '确认框打开失败，请重试', icon: 'none' });
      }
    });
  },

  submitDeactivation: function() {
    if (!this.canRequestDeactivation()) return;
    this.setData({ submittingDeactivation: true });
    return accountService.requestDeactivation().then(deactivation => {
      if (!this._active) return;
      if (!deactivation) throw new Error('未能确认申请状态');
      this.setData({ submittingDeactivation: false, ...deactivationView(deactivation) });
      if (deactivation.status === 'PENDING') wx.showToast({ title: '注销申请已提交', icon: 'success' });
    }).catch(() => {
      if (!this._active) return;
      this.setData({ submittingDeactivation: false });
      wx.showToast({ title: '暂未确认提交结果，正在查询', icon: 'none' });
      return this.loadDeactivation();
    });
  }
});
