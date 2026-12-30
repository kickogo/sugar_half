const orderService = require('../../services/orders');
const cart = require('../../services/cart');
const { formatSpecLines } = require('../../utils/goods-spec');
const payment = require('../../services/payment');
const addressService = require('../../services/address');
const { readOrderMode, writeOrderMode } = require('../../utils/order-mode');
const { consumeAddon } = require('../../utils/checkout-addon');

function canDeliver(config) {
  return Boolean(config && config.capabilities && config.capabilities.deliveryAvailable === true);
}

function requestId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

const { methods, intent } = require('./club');

Page({
  ...methods,
  data: {
    clubEnabled:false, clubLoading:false, clubPricing:false, clubQuote:null, clubError:'',
    benefitId:'', useBalance:false, coupons:[], couponIndex:0, canUseBalance:false, balanceText:'0.00',
    loading: true, submitting: false, quoting: false, error: '', cartItemIds: [], items: [],
    fulfillmentType: 'STORE_PICKUP', pickupConfirmationRequired: false,
    config: null, slots: [], slotIndex: -1,
    addressFields: [
      { key: 'name', label: '收货人', placeholder: '请输入收货人姓名', type: 'text' },
      { key: 'phone', label: '手机号', placeholder: '请输入中国大陆手机号', type: 'number' },
      { key: 'province', label: '省份', placeholder: '例如：广东省', type: 'text' },
      { key: 'city', label: '城市', placeholder: '例如：深圳市', type: 'text' },
      { key: 'district', label: '区县', placeholder: '例如：南山区', type: 'text' },
      { key: 'street', label: '街道（选填）', placeholder: '例如：粤海街道', type: 'text' },
      { key: 'detail', label: '详细地址', placeholder: '小区、楼栋、门牌号', type: 'text' }
    ],
    address: { name: '', phone: '', province: '', city: '', district: '', street: '', detail: '' },
    addressSource: 'temporary', selectedAddressId: '', selectedAddress: null,
    addressBookLoading: true, addressBookError: '', savedAddressCount: 0,
    route: null, subtotalText: '0.00', totalText: '0.00', checkoutRequestId: '',
    chooseAddressAvailable: true
  },

  onLoad(options) {
    this._pageActive = true;
    this._quoteSequence = 0;
    this._skipFirstAddressRefresh = true;
    this._addressInitialized = false;
    const cartItemIds = decodeURIComponent(options.ids || '').split(',').filter(Boolean);
    this._requestedAddon = consumeAddon(cartItemIds);
    const chooseAddressAvailable = typeof wx.chooseAddress === 'function'
      && (typeof wx.canIUse !== 'function' || wx.canIUse('chooseAddress'));
    this.setData({ cartItemIds, chooseAddressAvailable });
    if (!cartItemIds.length) return this.setData({ loading: false, error: '未选择结算商品' });
    this.loadCheckoutData();
    this.loadSavedAddresses();
  },

  loadCheckoutData() {
    if (!this._pageActive || this._checkoutLoadPending) return;
    this._checkoutLoadPending = true;
    const loadSequence = (this._checkoutLoadSequence || 0) + 1;
    this._checkoutLoadSequence = loadSequence;
    const cartItemIds = this.data.cartItemIds;
    if (!cartItemIds.length || cartItemIds.some(id => !cart.isCartId(id)) || new Set(cartItemIds).size !== cartItemIds.length) {
      this._checkoutLoadPending = false;
      this.setData({ loading: false, error: '结算商品无效，请返回购物车重新选择' });
      return;
    }
    return Promise.all([
      cart.list(),
      orderService.getConfig()
    ]).then(([cartRes, configRes]) => {
      if (!this._pageActive || loadSequence !== this._checkoutLoadSequence) return;
      this._checkoutLoadPending = false;
      const cartResult = cartRes && cartRes.result;
      const configResult = configRes && configRes.result;
      if (!cartResult || !cartResult.success) throw new Error(cartResult && cartResult.errMsg || '购物车加载失败');
      if (!configResult || !configResult.success) throw new Error(configResult && configResult.errMsg || '履约配置加载失败');
      if (!Array.isArray(cartResult.data)) throw new Error('购物车数据异常，请返回刷新');
      const selected = cartResult.data.filter(item => item && cartItemIds.includes(item._id));
      if (selected.length !== cartItemIds.length || new Set(selected.map(item => item._id)).size !== cartItemIds.length) {
        throw new Error('购物车商品已变更，请返回刷新');
      }
      const subtotalCents = cart.subtotalCents(selected);
      if (subtotalCents === null) throw new Error('商品价格或数量异常，请返回购物车刷新');
      const config = configResult.data;
      if (!config || typeof config !== 'object') throw new Error('取货方式加载失败，请重试');
      // 首次加载继承上游选择。重试以本页确认的方式为准，即使本地缓存写入失败。
      if (!this._orderMode) this._orderMode = readOrderMode();
      const wantsDelivery = this._orderMode === 'delivery';
      const deliveryAvailable = canDeliver(config);
      const subtotalText = (subtotalCents / 100).toFixed(2);
      this._quoteSequence = (this._quoteSequence || 0) + 1;
      this.setData({
        clubEnabled:Boolean(config.capabilities && config.capabilities.clubEnabled === true),
        items: selected.map(item => ({...item, coreSpec: formatSpecLines(item.specData || cart.parseSpec(item.spec)).core})),
        config, slots: Array.isArray(config.slots) ? config.slots : [], slotIndex: -1, loading: false,
        fulfillmentType: wantsDelivery && deliveryAvailable ? 'DELIVERY' : 'STORE_PICKUP',
        pickupConfirmationRequired: wantsDelivery && !deliveryAvailable,
        route: null, quoting: false, subtotalText, totalText: subtotalText, addons: [], addonIndex: 0, selectedAddon: null
      });
      this._baseSubtotalCents = subtotalCents;
      if (this.data.clubEnabled) return this.loadClub();
      if (this._requestedAddon) {
        this._requestedAddon = null;
        wx.showToast({ title: '加价购暂不可用，未加入订单', icon: 'none' });
      }
    }).catch(error => {
      if (!this._pageActive || loadSequence !== this._checkoutLoadSequence) return;
      this._checkoutLoadPending = false;
      this.setData({ loading: false, error: error.message || '加载失败' });
    });
  },

  onShow() {
    this._pageActive = true;
    if (this.data.submitting) this.setData({ submitting: false });
    if (this.data.quoting) this.setData({ quoting: false });
    if (this.data.loading && this.data.cartItemIds.length && !this._checkoutLoadPending) this.loadCheckoutData();
    if (this._skipFirstAddressRefresh) this._skipFirstAddressRefresh = false;
    else { this.loadSavedAddresses(); this.loadClub(); }
  },

  onHide() {
    this._pageActive = false;
    this._clubVisit = this._clubPrice = null;
    this._checkoutLoadPending = false;
    this._addressLoadPending = false;
    this._checkoutLoadSequence = (this._checkoutLoadSequence || 0) + 1;
    this._addressLoadSequence = (this._addressLoadSequence || 0) + 1;
    this._quoteSequence = (this._quoteSequence || 0) + 1;
    this._submitSequence = (this._submitSequence || 0) + 1;
  },

  onUnload() { this.onHide(); },

  selectFulfillment(event) {
    if (this.data.loading || this.data.submitting || this.data.error) return;
    const dataset = event && event.currentTarget && event.currentTarget.dataset;
    const fulfillmentType = dataset && dataset.type;
    if (fulfillmentType !== 'STORE_PICKUP' && fulfillmentType !== 'DELIVERY') return;
    if (fulfillmentType === 'DELIVERY' && !canDeliver(this.data.config)) {
      return wx.showToast({ title: '暂不支持配送，请选择到店自提', icon: 'none' });
    }
    if (fulfillmentType === this.data.fulfillmentType && !this.data.pickupConfirmationRequired) return;
    this._orderMode = fulfillmentType === 'DELIVERY' ? 'delivery' : 'pickup';
    writeOrderMode(this._orderMode);
    this._quoteSequence = (this._quoteSequence || 0) + 1;
    this.setData({ fulfillmentType, pickupConfirmationRequired: false, route: null, quoting: false });
    this.updateTotal();
  },

  loadSavedAddresses() {
    if (this._addressLoadPending) return;
    this._addressLoadPending = true;
    const sequence = (this._addressLoadSequence || 0) + 1;
    this._addressLoadSequence = sequence;
    this.setData({ addressBookLoading: true, addressBookError: '' });
    addressService.list().then(addresses => {
      if (!this._pageActive || sequence !== this._addressLoadSequence) return;
      this._addressLoadPending = false;
      const selected = addresses.find(item => item._id === this.data.selectedAddressId);
      const defaultAddress = addresses.find(item => item.isDefault) || addresses[0] || null;
      let patch = { addressBookLoading: false, addressBookError: '', savedAddressCount: addresses.length };
      if (selected) {
        patch = { ...patch, addressSource: 'saved', selectedAddressId: selected._id, selectedAddress: selected };
      } else if (!this._addressInitialized || this.data.addressSource === 'saved') {
        patch = defaultAddress
          ? { ...patch, addressSource: 'saved', selectedAddressId: defaultAddress._id, selectedAddress: defaultAddress }
          : { ...patch, addressSource: 'temporary', selectedAddressId: '', selectedAddress: null };
      }
      this._addressInitialized = true;
      const hasSelectionPatch = Object.prototype.hasOwnProperty.call(patch, 'selectedAddress');
      const changed = hasSelectionPatch && (
        this.data.addressSource !== patch.addressSource
        || this.data.selectedAddressId !== patch.selectedAddressId
        || JSON.stringify(this.data.selectedAddress || null) !== JSON.stringify(patch.selectedAddress || null)
      );
      if (changed) {
        this._quoteSequence = (this._quoteSequence || 0) + 1;
        patch.route = null;
        patch.quoting = false;
      }
      this.setData(patch, () => { if (changed) this.updateTotal(); });
    }).catch(error => {
      if (!this._pageActive || sequence !== this._addressLoadSequence) return;
      this._addressLoadPending = false;
      this._addressInitialized = true;
      this.setData({ addressBookLoading: false, addressBookError: error.message || '地址簿加载失败，可使用临时地址' });
    });
  },

  retryAddressBook() {
    this.loadSavedAddresses();
  },

  retryCheckout() {
    if (this._checkoutLoadPending) return;
    this.setData({ loading: true, error: '' });
    this.loadCheckoutData();
  },

  openAddressBook() {
    wx.navigateTo({
      url: '/pages/addresses/addresses?mode=select',
      success: navigation => {
        navigation.eventChannel.on('selectAddress', address => {
          if (!address || !address._id) return;
          this._quoteSequence = (this._quoteSequence || 0) + 1;
          this.setData({
            addressSource: 'saved', selectedAddressId: address._id,
            selectedAddress: address, route: null, quoting: false
          }, () => this.updateTotal());
        });
      },
      fail: () => wx.showToast({ title: '暂时无法打开地址簿', icon: 'none' })
    });
  },

  setTemporaryAddress(patch = {}) {
    // 用户已主动选择临时地址，首次地址簿请求只应更新地址数量。
    this._addressInitialized = true;
    this._quoteSequence = (this._quoteSequence || 0) + 1;
    this.setData({
      ...patch, addressSource: 'temporary', selectedAddressId: '', selectedAddress: null,
      route: null, quoting: false
    });
    this.updateTotal();
  },

  useTemporaryAddress() {
    this.setTemporaryAddress();
  },

  chooseAddress() {
    if (!this.data.chooseAddressAvailable) {
      return wx.showToast({ title: '请手工填写配送地址', icon: 'none' });
    }
    wx.chooseAddress({
      success: value => this.setTemporaryAddress({
        address: {
          name: value.userName || '', phone: value.telNumber || '', province: value.provinceName || '',
          city: value.cityName || '', district: value.countyName || '', street: value.streetName || '',
          detail: value.detailInfoNew || value.detailInfo || ''
        }
      }),
      fail: () => wx.showToast({ title: '可继续手工填写地址', icon: 'none' })
    });
  },

  onAddressInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setTemporaryAddress({ ['address.' + field]: event.detail.value });
  },

  onSlotChange(event) { this.setData({ slotIndex: Number(event.detail.value) }); },

  quoteDelivery() {
    if (this.data.quoting || this.data.submitting) return;
    const address = this.data.addressSource === 'saved' ? this.data.selectedAddress : this.data.address;
    if (!address) return wx.showToast({ title: '请选择或填写配送地址', icon: 'none' });
    const quoteSequence = (this._quoteSequence || 0) + 1;
    this._quoteSequence = quoteSequence;
    this.setData({ quoting: true, route: null });
    this.updateTotal();
    orderService.quote(address).then(res => {
      if (!this._pageActive || quoteSequence !== this._quoteSequence) return;
      const result = res && res.result;
      if (!result || result.success !== true) throw new Error(result && result.errMsg || '配送报价失败');
      const route = result.data && result.data.route;
      if (!route || !Number.isSafeInteger(route.deliveryFeeCents) || route.deliveryFeeCents < 0) {
        throw new Error('配送费异常，请重新获取报价');
      }
      this.setData({ route, quoting: false, 'config.storeConfigVersion': result.data.storeConfigVersion });
      this.updateTotal();
    }).catch(error => {
      if (!this._pageActive || quoteSequence !== this._quoteSequence) return;
      this.setData({ quoting: false, route: null });
      this.updateTotal();
      wx.showToast({ title: error.message || '配送报价失败', icon: 'none' });
    });
  },

  updateTotal() {
    const subtotalCents = Math.round(Number(this.data.subtotalText) * 100);
    const fee = this.data.fulfillmentType === 'DELIVERY' && this.data.route ? this.data.route.deliveryFeeCents : 0;
    this.setData({ totalText: ((subtotalCents + fee) / 100).toFixed(2) });
    if (this.data.clubEnabled) this.refreshPrice();
  },

  submitOrder() {
    if (this.data.submitting || this.data.quoting || this.data.loading || this.data.error) return;
    if (this.data.pickupConfirmationRequired) {
      return wx.showToast({ title: '配送暂不可用，请先确认自提', icon: 'none' });
    }
    if (this.data.slotIndex < 0) return wx.showToast({ title: '请选择预约时段', icon: 'none' });
    if (this.data.fulfillmentType === 'DELIVERY' && !this.data.route) return wx.showToast({ title: '请先获取配送报价', icon: 'none' });
    if (this.data.fulfillmentType === 'DELIVERY' && this.data.addressSource === 'saved' && !this.data.selectedAddressId) {
      return wx.showToast({ title: '请选择配送地址', icon: 'none' });
    }
    if (this.data.clubEnabled && (!this.data.clubQuote || this.data.clubLoading || this.data.clubPricing)) {
      return wx.showToast({title:'请先确认会员报价', icon:'none'});
    }
    const checkoutRequestId = this.data.checkoutRequestId || requestId('checkout');
    const submitSequence = (this._submitSequence || 0) + 1;
    this._submitSequence = submitSequence;
    this.setData({ submitting: true, checkoutRequestId });
    const deliveryIntent = this.data.fulfillmentType !== 'DELIVERY' ? {} : this.data.addressSource === 'saved'
      ? { addressId: this.data.selectedAddressId }
      : { address: this.data.address };
    orderService.create({
      requestId: checkoutRequestId, cartItemIds: this.data.cartItemIds,
      fulfillmentType: this.data.fulfillmentType, scheduleSlot: { id: this.data.slots[this.data.slotIndex].id },
      storeConfigVersion: this.data.config.storeConfigVersion,
      ...(this.data.clubEnabled ? { club: { ...intent(this.data).club, expectedTotalCents:this.data.clubQuote.totalPriceCents } } : {}),
      ...(this.data.selectedAddon ? { addon: this.data.selectedAddon } : {}),
      ...deliveryIntent
    }).then(async res => {
      if (!this._pageActive || submitSequence !== this._submitSequence) return;
      const result = res && res.result;
      const addonRejected = this.data.selectedAddon && result && (/^ADDON_/.test(result.code) || result.code === 'INVALID_SPEC');
      if (result && !result.success && this.data.clubEnabled && (addonRejected || /^CLUB_/.test(result.code))) {
        this.setData({submitting:false,clubQuote:null,clubError:result.errMsg || '请重新确认优惠'});
        return;
      }
      if (!result || !result.success) throw new Error(result && result.errMsg || '创建订单失败');
      const orderId = result.data.order._id;
      const paymentAvailable = Boolean(this.data.config && this.data.config.capabilities
        && this.data.config.capabilities.paymentAvailable);
      if (!paymentAvailable) {
        wx.showToast({ title: '订单已创建，支付暂不可用', icon: 'none' });
      } else try {
        const paymentResult = await payment.payOrder({ orderId, requestId: requestId('payment') });
        if (!this._pageActive || submitSequence !== this._submitSequence) return;
        if (paymentResult.state === 'CONFIRMED') wx.showToast({ title: '支付成功', icon: 'success' });
        else if (paymentResult.state === 'CANCELLED') wx.showToast({ title: '已取消支付，可在订单详情继续', icon: 'none' });
        else if (paymentResult.state === 'FAILED') wx.showToast({ title: '支付未完成，可在订单详情重试', icon: 'none' });
        else wx.showToast({ title: '支付结果确认中，请稍后查看', icon: 'none' });
      } catch (error) {
        if (!this._pageActive || submitSequence !== this._submitSequence) return;
        wx.showToast({ title: error.message || '暂时无法发起支付，可在订单详情重试', icon: 'none' });
      }
      if (!this._pageActive || submitSequence !== this._submitSequence) return;
      this.setData({ submitting: false });
      wx.redirectTo({ url: `/pages/order-detail/order-detail?id=${encodeURIComponent(orderId)}` });
    }).catch(error => { if (!this._pageActive || submitSequence !== this._submitSequence) return; this.setData({ submitting: false }); wx.showToast({ title: error.message || '创建订单失败', icon: 'none' }); });
  }
});
