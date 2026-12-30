const addressService = require('../../services/address');

function emptyAddress() {
  return { name: '', phone: '', province: '', city: '', district: '', street: '', detail: '', coordinates: null };
}

function normalizeCoordinates(value) {
  if (!value || typeof value !== 'object') return null;
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function locationText(value) {
  return [value && value.name, value && value.address]
    .filter(item => typeof item === 'string' && item.trim())
    .map(item => item.trim()).join(' ');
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
    importing: false,
    locating: false,
    selectedPlace: '',
    chooseAddressAvailable: true,
    chooseLocationAvailable: true,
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
    let addressId = '';
    if (options && options.id) {
      try {
        addressId = decodeURIComponent(options.id);
      } catch (_) {
        return this.setData({ state: 'error', error: '地址信息无效，请返回地址簿重新选择' });
      }
    }
    const chooseAddressAvailable = typeof wx.chooseAddress === 'function'
      && (typeof wx.canIUse !== 'function' || wx.canIUse('chooseAddress'));
    const chooseLocationAvailable = typeof wx.chooseLocation === 'function'
      && (typeof wx.canIUse !== 'function' || wx.canIUse('chooseLocation'));
    this.setData({ addressId, chooseAddressAvailable, chooseLocationAvailable });
    wx.setNavigationBarTitle({ title: addressId ? '编辑收货地址' : '新增收货地址' });
    if (addressId) return this.loadAddress();
  },

  onUnload() {
    this._pageActive = false;
    this._addressRead = null;
    this._locationRequest = null;
  },

  loadAddress() {
    if (!this._pageActive || !this.data.addressId) return;
    const read = this._addressRead = {};
    this.setData({ state: 'loading', error: '' });
    return addressService.get(this.data.addressId).then(address => {
      if (this._addressRead !== read) return;
      const coordinates = normalizeCoordinates(address.coordinates);
      this.setData({
        state: 'ready',
        form: {
          name: address.name, phone: address.phone, province: address.province,
          city: address.city, district: address.district, street: address.street, detail: address.detail, coordinates
        },
        selectedPlace: coordinates ? address.detail : '',
        isDefault: address.isDefault,
        version: address.version
      });
    }).catch(error => {
      if (this._addressRead !== read) return;
      this.setData({ state: 'error', error: error.message || '地址加载失败，请重试' });
    });
  },

  onRetry() {
    this.loadAddress();
  },

  onInput(event) {
    if (this.data.submitting || this.data.importing || this.data.locating) return;
    const field = event.currentTarget.dataset.field;
    if (!this.data.fields.some(item => item.key === field)) return;
    this.setData({ [`form.${field}`]: event.detail.value });
  },

  onDefaultChange(event) {
    if (this.data.submitting || this.data.importing || this.data.locating) return;
    this.setData({ isDefault: event.detail.value === true });
  },

  onImportAddress() {
    if (!this._pageActive || this.data.importing || this.data.locating || this.data.submitting || this.data.state !== 'ready') return;
    if (!this.data.chooseAddressAvailable) {
      return wx.showToast({ title: '当前无法导入，请手工填写', icon: 'none' });
    }
    this.setData({ importing: true });
    wx.chooseAddress({
      success: value => {
        if (!this._pageActive) return;
        this.setData({
          importing: false,
          form: {
            name: value.userName || '',
            phone: value.telNumber || '',
            province: value.provinceName || '',
            city: value.cityName || '',
            district: value.countyName || '',
            street: value.streetName || '',
            detail: value.detailInfoNew || value.detailInfo || '',
            coordinates: null
          },
          selectedPlace: ''
        });
      },
      fail: result => {
        if (!this._pageActive) return;
        this.setData({ importing: false });
        if (result && /cancel/i.test(result.errMsg || '')) return;
        wx.showToast({ title: '导入失败，可继续手工填写', icon: 'none' });
      }
    });
  },

  onChooseLocation() {
    if (!this._pageActive || this.data.importing || this.data.locating || this.data.submitting || this.data.state !== 'ready') return;
    if (!this.data.chooseLocationAvailable) {
      return wx.showToast({ title: '当前无法打开地图选点，请手工填写', icon: 'none' });
    }
    const request = this._locationRequest = {};
    this.setData({ locating: true });
    wx.chooseLocation({
      success: value => {
        if (!this._pageActive || this._locationRequest !== request) return;
        const coordinates = normalizeCoordinates(value);
        const detail = locationText(value).slice(0, 120);
        if (!coordinates || detail.length < 2) {
          this.setData({ locating: false });
          return wx.showToast({ title: '地图没有返回有效位置，请重试', icon: 'none' });
        }
        this.setData({
          locating: false,
          selectedPlace: detail,
          form: { ...this.data.form, detail, coordinates }
        });
      },
      fail: result => {
        if (!this._pageActive || this._locationRequest !== request) return;
        this.setData({ locating: false });
        if (result && /cancel/i.test(result.errMsg || '')) return;
        wx.showToast({ title: '地图选点失败，可继续手工填写', icon: 'none' });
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
    if (!this._pageActive || this.data.submitting || this.data.importing || this.data.locating || this.data.state !== 'ready') return;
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
    return request.then(saved => {
      if (!this._pageActive) return;
      wx.navigateBack({
        success: () => wx.showToast({ title: '地址已保存', icon: 'success' }),
        fail: () => {
          if (!this._pageActive) return;
          // 写入已成功，留在本页时后续保存应更新同一条地址。
          this.setData({ submitting: false, addressId: saved._id, version: saved.version, isDefault: saved.isDefault });
          wx.setNavigationBarTitle({ title: '编辑收货地址' });
          wx.showToast({ title: '已保存，请手动返回', icon: 'none' });
        }
      });
    }).catch(error => {
      if (!this._pageActive) return;
      this.setData({ submitting: false });
      wx.showToast({ title: error.message || '保存失败，请重试', icon: 'none' });
      if (error.code === 'VERSION_CONFLICT') this.loadAddress();
    });
  }
});
