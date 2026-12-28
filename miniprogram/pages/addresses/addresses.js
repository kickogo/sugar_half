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
    this._loadSequence = 0;
    this.setData({ selectMode: Boolean(options && options.mode === 'select') });
  },

  onShow() {
    this._pageActive = true;
    // 未完成的删除或设置默认地址会在返回结果后主动刷新。
    if (!this._writing) return this.loadAddresses();
  },

  onHide() {
    this._pageActive = false;
    this._loadSequence += 1;
    this._prompt = null;
    this._navigating = false;
  },

  onUnload() { this.onHide(); },

  loadAddresses() {
    const sequence = ++this._loadSequence;
    this.setData({ state: 'loading', error: '', operatingId: '' });
    return addressService.list().then(addresses => {
      if (!this._pageActive || sequence !== this._loadSequence) return;
      this.setData({ addresses, state: addresses.length ? 'ready' : 'empty' });
    }).catch(error => {
      if (!this._pageActive || sequence !== this._loadSequence) return;
      this.setData({ state: 'error', error: error.message || '地址加载失败，请重试' });
    });
  },

  onRetry() {
    if (this._pageActive && this.data.state === 'error') return this.loadAddresses();
  },

  onAdd() {
    if (this.data.addresses.length >= 10) {
      return wx.showToast({ title: '最多保存 10 个地址', icon: 'none' });
    }
    this.openEditor();
  },

  onAddressTap(event) {
    const address = this.findAddress(event.currentTarget.dataset.id);
    if (!address) return;
    if (this.data.selectMode) {
      const channel = this.getOpenerEventChannel && this.getOpenerEventChannel();
      if (!channel || typeof channel.emit !== 'function') {
        return wx.showToast({ title: '请从结算页重新选择地址', icon: 'none' });
      }
      this._navigating = true;
      channel.emit('selectAddress', address);
      return wx.navigateBack({ fail: () => { this._navigating = false; } });
    }
    this.openEditor(address);
  },

  onEdit(event) {
    const address = this.findAddress(event.currentTarget.dataset.id);
    if (address) this.openEditor(address);
  },

  openEditor(address) {
    if (!this._pageActive || this.data.state === 'loading' || this.data.operatingId || this._prompt || this._navigating) return;
    this._navigating = true;
    const query = address ? '?id=' + encodeURIComponent(address._id) : '';
    wx.navigateTo({
      url: '/pages/address-edit/address-edit' + query,
      fail: () => {
        this._navigating = false;
        if (this._pageActive) wx.showToast({ title: '暂时无法打开地址编辑页', icon: 'none' });
      }
    });
  },

  findAddress(id) {
    if (!this._pageActive || this.data.state !== 'ready' || this.data.operatingId || this._prompt || this._navigating) return;
    return this.data.addresses.find(item => item._id === id);
  },

  onSetDefault(event) {
    const address = this.findAddress(event.currentTarget.dataset.id);
    if (!address || address.isDefault) return;
    return this.applyChange(address, addressService.setDefault, '已设为默认地址');
  },

  onRemove(event) {
    const address = this.findAddress(event.currentTarget.dataset.id);
    if (!address) return;
    const prompt = this._prompt = {};
    wx.showModal({
      title: '删除收货地址',
      content: '删除后无法恢复，历史订单中的地址不会改变。',
      confirmText: '删除',
      confirmColor: '#ad304c',
      success: result => {
        if (prompt !== this._prompt) return;
        this._prompt = null;
        if (!result.confirm || this.findAddress(address._id) !== address) return;
        return this.applyChange(address, addressService.remove, '已删除');
      },
      fail: () => { if (prompt === this._prompt) this._prompt = null; }
    });
  },

  async applyChange(address, action, title) {
    this._writing = true;
    this.setData({ operatingId: address._id });
    try {
      await action(address._id, address.version);
      if (this._pageActive) wx.showToast({ title, icon: 'success' });
    } catch (error) {
      if (this._pageActive) wx.showToast({ title: error.message || '操作失败，请重试', icon: 'none' });
    }
    this._writing = false;
    if (this._pageActive) return this.loadAddresses();
  }
});
