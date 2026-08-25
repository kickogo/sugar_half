function requestId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

Page({
  data: {
    loading: true, submitting: false, quoting: false, error: '', cartItemIds: [], items: [],
    fulfillmentType: 'STORE_PICKUP', config: null, slots: [], slotIndex: -1,
    addressFields: ['name', 'phone', 'province', 'city', 'district', 'street', 'detail'],
    address: { name: '', phone: '', province: '', city: '', district: '', street: '', detail: '' },
    route: null, subtotalText: '0.00', totalText: '0.00', checkoutRequestId: '',
    chooseAddressAvailable: true
  },

  onLoad(options) {
    const cartItemIds = decodeURIComponent(options.ids || '').split(',').filter(Boolean);
    const chooseAddressAvailable = typeof wx.chooseAddress === 'function'
      && (typeof wx.canIUse !== 'function' || wx.canIUse('chooseAddress'));
    this.setData({ cartItemIds, chooseAddressAvailable });
    if (!cartItemIds.length) return this.setData({ loading: false, error: '未选择结算商品' });
    Promise.all([
      wx.cloud.callFunction({ name: 'getCartList', data: {} }),
      wx.cloud.callFunction({ name: 'orderService', data: { action: 'getConfig' } })
    ]).then(([cartRes, configRes]) => {
      const cartResult = cartRes && cartRes.result;
      const configResult = configRes && configRes.result;
      if (!cartResult || !cartResult.success) throw new Error(cartResult && cartResult.errMsg || '购物车加载失败');
      if (!configResult || !configResult.success) throw new Error(configResult && configResult.errMsg || '履约配置加载失败');
      const selected = (cartResult.data || []).filter(item => cartItemIds.includes(item._id));
      if (selected.length !== cartItemIds.length) throw new Error('购物车商品已变更，请返回刷新');
      const subtotalCents = selected.reduce((sum, item) => sum + (Number.isSafeInteger(item.priceCents) ? item.priceCents : Math.round(Number(item.price || 0) * 100)) * item.quantity, 0);
      this.setData({ items: selected, config: configResult.data, slots: configResult.data.slots || [], subtotalText: (subtotalCents / 100).toFixed(2), totalText: (subtotalCents / 100).toFixed(2), loading: false });
    }).catch(error => this.setData({ loading: false, error: error.message || '加载失败' }));
  },

  selectFulfillment(event) {
    const fulfillmentType = event.currentTarget.dataset.type;
    if (fulfillmentType === 'DELIVERY' && this.data.config && !this.data.config.capabilities.deliveryAvailable) {
      return wx.showToast({ title: '配送路线服务未就绪，请选择自提', icon: 'none' });
    }
    this.setData({ fulfillmentType, route: null });
    this.updateTotal();
  },

  chooseAddress() {
    if (!this.data.chooseAddressAvailable) {
      return wx.showToast({ title: '请手工填写配送地址', icon: 'none' });
    }
    wx.chooseAddress({
      success: value => {
        this.setData({ address: { name: value.userName || '', phone: value.telNumber || '', province: value.provinceName || '', city: value.cityName || '', district: value.countyName || '', street: value.streetName || '', detail: value.detailInfoNew || value.detailInfo || '' }, route: null });
        this.updateTotal();
      },
      fail: () => wx.showToast({ title: '可继续手工填写地址', icon: 'none' })
    });
  },

  onAddressInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`address.${field}`]: event.detail.value, route: null });
    this.updateTotal();
  },

  onSlotChange(event) { this.setData({ slotIndex: Number(event.detail.value) }); },

  quoteDelivery() {
    if (this.data.quoting) return;
    this.setData({ quoting: true });
    wx.cloud.callFunction({ name: 'orderService', data: { action: 'quote', address: this.data.address } }).then(res => {
      const result = res && res.result;
      if (!result || !result.success) throw new Error(result && result.errMsg || '配送报价失败');
      this.setData({ route: result.data.route, quoting: false });
      this.updateTotal();
    }).catch(error => { this.setData({ quoting: false, route: null }); wx.showToast({ title: error.message || '配送报价失败', icon: 'none' }); });
  },

  updateTotal() {
    const subtotalCents = Math.round(Number(this.data.subtotalText) * 100);
    const fee = this.data.fulfillmentType === 'DELIVERY' && this.data.route ? this.data.route.deliveryFeeCents : 0;
    this.setData({ totalText: ((subtotalCents + fee) / 100).toFixed(2) });
  },

  submitOrder() {
    if (this.data.submitting) return;
    if (this.data.slotIndex < 0) return wx.showToast({ title: '请选择履约时段', icon: 'none' });
    if (this.data.fulfillmentType === 'DELIVERY' && !this.data.route) return wx.showToast({ title: '请先获取服务端配送报价', icon: 'none' });
    const checkoutRequestId = this.data.checkoutRequestId || requestId('checkout');
    this.setData({ submitting: true, checkoutRequestId });
    wx.cloud.callFunction({ name: 'orderService', data: {
      action: 'create', requestId: checkoutRequestId, cartItemIds: this.data.cartItemIds,
      fulfillmentType: this.data.fulfillmentType, scheduleSlot: { id: this.data.slots[this.data.slotIndex].id },
      address: this.data.fulfillmentType === 'DELIVERY' ? this.data.address : undefined
    } }).then(res => {
      const result = res && res.result;
      if (!result || !result.success) throw new Error(result && result.errMsg || '创建订单失败');
      this.setData({ submitting: false });
      wx.redirectTo({ url: `/pages/order-detail/order-detail?id=${encodeURIComponent(result.data.order._id)}` });
    }).catch(error => { this.setData({ submitting: false }); wx.showToast({ title: error.message || '创建订单失败', icon: 'none' }); });
  }
});
