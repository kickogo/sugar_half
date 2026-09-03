const addressService = require('../../services/address');

function emptyAddress() {
  return { name: '', phone: '', province: '', city: '', district: '', street: '', detail: '' };
}

Page({
  data: {
    state: 'ready',
    error: '',
    addressId: '',
    version: 0,
    form: emptyAddress(),
    isDefault: false,
    submitting: false,
    chooseAddressAvailable: true,
    fields: [
      { key: 'name', label: '收货人', placeholder: '请输入收货人姓名', maxlength: 40, type: 'text' },
      { key: 'phone', label: '手机号', placeholder: '请输入中国大陆手机号', maxlength: 11, type: 'number' },
      { key: 'province', label: '省份', placeholder: '例如：广东省', maxlength: 30, type: 'text' },
      { key: 'city', label: '城市', placeholder: '例如：深圳市', maxlength: 30, type: 'text' },
      { key: 'district', label: '区县', placeholder: '例如：南山区', maxlength: 30, type: 'text' },
      { key: 'street', label: '街道（选填）', placeholder: '例如：粤海街道', maxlength: 60, type: 'text' },
      { key: 'detail', label: '详细地址', placeholder: '小区、楼栋、门牌号', maxlength: 120, type: 'text' }
    ]
  },

  onLoad(options) {
    this._pageActive = true;
    const addressId = options && options.id ? decodeURIComponent(options.id) : '';
    const chooseAddressAvailable = typeof wx.chooseAddress === 'function'
      && (typeof wx.canIUse !== 'function' || wx.canIUse('chooseAddress'));
    this.setData({ addressId, chooseAddressAvailable });
    wx.setNavigationBarTitle({ title: addressId ? '编辑收货地址' : '新增收货地址' });
    if (addressId) this.loadAddress();
  },

  onUnload() {
    this._pageActive = false;
  },

  loadAddress() {
    this.setData({ state: 'loading', error: '' });
    return addressService.get(this.data.addressId).then(address => {
      if (!this._pageActive) return;
      this.setData({
        state: 'ready',
        form: {
          name: address.name, phone: address.phone, province: address.province,
          city: address.city, district: address.district, street: address.street, detail: address.detail
        },
        isDefault: address.isDefault,
        version: address.version
      });
    }).catch(error => {
      if (!this._pageActive) return;
      this.setData({ state: 'error', error: error.message || '地址加载失败，请重试' });
    });
  },

  onRetry() {
    this.loadAddress();
  },

  onInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`form.${field}`]: event.detail.value });
  },

  onDefaultChange(event) {
    this.setData({ isDefault: event.detail.value === true });
  },

  onImportAddress() {
    if (!this.data.chooseAddressAvailable || this.data.submitting) {
      return wx.showToast({ title: '当前无法导入，请手工填写', icon: 'none' });
    }
    wx.chooseAddress({
      success: value => this.setData({ form: {
        name: value.userName || '',
        phone: value.telNumber || '',
        province: value.provinceName || '',
        city: value.cityName || '',
        district: value.countyName || '',
        street: value.streetName || '',
        detail: value.detailInfoNew || value.detailInfo || ''
      } }),
      fail: result => {
        if (result && /cancel/i.test(result.errMsg || '')) return;
        wx.showToast({ title: '导入失败，可继续手工填写', icon: 'none' });
      }
    });
  },

  validateForm() {
    const form = Object.keys(this.data.form).reduce((result, field) => {
      result[field] = String(this.data.form[field] || '').trim();
      return result;
    }, {});
    if (!form.name || !form.phone || !form.province || !form.city || !form.district || !form.detail) {
      throw new Error('请填写完整的收货地址');
    }
    if (!/^1[3-9]\d{9}$/.test(form.phone)) throw new Error('请输入有效的中国大陆手机号');
    return form;
  },

  onSubmit() {
    if (this.data.submitting || this.data.state !== 'ready') return;
    let form;
    try {
      form = this.validateForm();
    } catch (error) {
      return wx.showToast({ title: error.message, icon: 'none' });
    }
    this.setData({ submitting: true });
    const request = this.data.addressId
      ? addressService.update(this.data.addressId, this.data.version, form, this.data.isDefault)
      : addressService.create(form, this.data.isDefault);
    request.then(() => {
      if (!this._pageActive) return;
      wx.navigateBack({
        success: () => wx.showToast({ title: '地址已保存', icon: 'success' }),
        fail: () => this.setData({ submitting: false })
      });
    }).catch(error => {
      if (!this._pageActive) return;
      this.setData({ submitting: false });
      wx.showToast({ title: error.message || '保存失败，请重试', icon: 'none' });
      if (error.code === 'VERSION_CONFLICT') this.loadAddress();
    });
  }
});
