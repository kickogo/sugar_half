'use strict';

const staffService = require('../services/staff');

function createOperationsPage(options) {
  return {
    data: {
      title: options.title,
      description: options.description,
      capabilityState: 'idle',
      capabilityError: '',
      authorized: false
    },

    onLoad() {
      this._pageActive = true;
      this._skipFirstShow = true;
      this._capabilitySequence = 0;
      this.checkCapabilities();
    },

    onShow() {
      this._pageActive = true;
      if (this._skipFirstShow) {
        this._skipFirstShow = false;
        return;
      }
      this.checkCapabilities();
    },

    onHide() {
      this.deactivatePage();
    },

    onUnload() {
      this.deactivatePage();
    },

    deactivatePage() {
      this._pageActive = false;
      this._capabilitySequence += 1;
      this.setData({ capabilityState: 'idle', capabilityError: '', authorized: false });
    },

    checkCapabilities() {
      const sequence = ++this._capabilitySequence;
      this.setData({ capabilityState: 'loading', capabilityError: '', authorized: false });
      return staffService.getCapabilities().then(capability => {
        if (!this._pageActive || sequence !== this._capabilitySequence) return;
        if (!capability.canUseStaffWorkbench || capability.role !== 'admin') {
          this.revokeAndExit('运营工作台已不可用');
          return;
        }
        this.setData({ capabilityState: 'success', capabilityError: '', authorized: true });
      }).catch(error => {
        if (!this._pageActive || sequence !== this._capabilitySequence) return;
        if (staffService.isAccessError(error)) {
          this.revokeAndExit(error.message);
          return;
        }
        this.setData({
          capabilityState: 'error',
          capabilityError: error.message || '权限校验失败',
          authorized: false
        });
      });
    },

    revokeAndExit(message) {
      this._capabilitySequence += 1;
      this.setData({ capabilityState: 'error', capabilityError: message || '', authorized: false });
      wx.showToast({ title: message || '无法访问运营工作台', icon: 'none' });
      wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
    },

    onRetry() {
      this._pageActive = true;
      this.checkCapabilities();
    },

    onBack() {
      wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
    }
  };
}

module.exports = { createOperationsPage };
