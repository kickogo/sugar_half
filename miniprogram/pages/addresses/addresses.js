const addressService = require('../../services/address');

Page({
  data: {
    state: 'loading',
    error: '',
    addresses: [],
    selectMode: false,
    operatingId: ''
  },

  onLoad(options) {
    this._pageActive = true;
    this._loadSequence = 0;
    this.setData({ selectMode: options && options.mode === 'select' });
  },

  onShow() {
    this._pageActive = true;
    this.loadAddresses();
  },

  onHide() {
    this._pageActive = false;
    this._loadSequence += 1;
  },

  onUnload() {
    this.onHide();
  },

  loadAddresses() {
    const sequence = ++this._loadSequence;
    this.setData({ state: 'loading', error: '' });
    return addressService.list().then(addresses => {
      if (!this._pageActive || sequence !== this._loadSequence) return;
      this.setData({ addresses, state: addresses.length ? 'ready' : 'empty' });
    }).catch(error => {
      if (!this._pageActive || sequence !== this._loadSequence) return;
      this.setData({ state: 'error', error: error.message || '地址加载失败，请重试' });
    });
  },

  onRetry() {
    this.loadAddresses();
  },

  onAdd() {
    if (this.data.addresses.length >= 10) {
      return wx.showToast({ title: '最多保存 10 个地址', icon: 'none' });
    }
    wx.navigateTo({ url: '/pages/address-edit/address-edit' });
  },

  onAddressTap(event) {
    const address = this.findAddress(event.currentTarget.dataset.id);
    if (!address) return;
    if (this.data.selectMode) {
      const channel = this.getOpenerEventChannel && this.getOpenerEventChannel();
      if (channel && typeof channel.emit === 'function') channel.emit('selectAddress', address);
      return wx.navigateBack();
    }
    this.openEditor(address);
  },

  onEdit(event) {
    const address = this.findAddress(event.currentTarget.dataset.id);
    if (address) this.openEditor(address);
  },

  openEditor(address) {
    wx.navigateTo({ url: `/pages/address-edit/address-edit?id=${encodeURIComponent(address._id)}` });
  },

  findAddress(id) {
    return this.data.addresses.find(item => item._id === id);
  },

  onSetDefault(event) {
    const address = this.findAddress(event.currentTarget.dataset.id);
    if (!address || address.isDefault || this.data.operatingId) return;
    this.setData({ operatingId: address._id });
    addressService.setDefault(address._id, address.version).then(() => {
      wx.showToast({ title: '已设为默认地址', icon: 'success' });
      return this.loadAddresses();
    }).catch(error => {
      wx.showToast({ title: error.message || '设置失败，请重试', icon: 'none' });
      if (error.code === 'VERSION_CONFLICT') this.loadAddresses();
    }).finally(() => {
      if (this._pageActive) this.setData({ operatingId: '' });
    });
  },

  onRemove(event) {
    const address = this.findAddress(event.currentTarget.dataset.id);
    if (!address || this.data.operatingId) return;
    wx.showModal({
      title: '删除收货地址',
      content: '删除后无法恢复，历史订单中的地址不会改变。',
      confirmText: '删除',
      confirmColor: '#c64f70',
      success: result => {
        if (!result.confirm) return;
        this.removeAddress(address);
      }
    });
  },

  removeAddress(address) {
    this.setData({ operatingId: address._id });
    addressService.remove(address._id, address.version).then(() => {
      wx.showToast({ title: '已删除', icon: 'success' });
      return this.loadAddresses();
    }).catch(error => {
      wx.showToast({ title: error.message || '删除失败，请重试', icon: 'none' });
      if (error.code === 'VERSION_CONFLICT') this.loadAddresses();
    }).finally(() => {
      if (this._pageActive) this.setData({ operatingId: '' });
    });
  }
});
