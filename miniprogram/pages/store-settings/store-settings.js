'use strict';

const storeConfig = require('../../services/store-config');
const staff = require('../../services/staff');

function form(config) {
  return { name: config.name || '', address: config.address || '', phone: config.phone || '',
    open: config.businessHours.open, close: config.businessHours.close,
    latitude: config.coordinates ? String(config.coordinates.latitude) : '', longitude: config.coordinates ? String(config.coordinates.longitude) : '',
    pickupEnabled: config.pickupEnabled, deliveryEnabled: config.deliveryEnabled,
    minAdvanceHours: String(config.minAdvanceHours), deliveryRadiusKm: String(config.deliveryRadiusMeters / 1000),
    deliveryRateYuan: String(config.deliveryRateCentsPerStartedKm / 100) };
}

Page({
  data: { loading: true, saving: false, error: '', config: null, form: null },
  onLoad() { this._active = true; this._requestSequence = 0; this.load(); },
  onShow() { const returning = this._active === false; this._active = true; if (returning) this.load(); },
  onHide() {
    this._active = false;
    this._requestSequence = (this._requestSequence || 0) + 1;
    this.setData({ loading: true, saving: false, error: '', config: null, form: null });
  },
  onUnload() {
    this._active = false;
    this._requestSequence = (this._requestSequence || 0) + 1;
  },
  async load() {
    const sequence = (this._requestSequence || 0) + 1;
    this._requestSequence = sequence;
    this.setData({ loading: true, error: '' });
    try {
      const capabilities = await staff.getCapabilities();
      if (!capabilities.canUseStaffWorkbench) throw Object.assign(new Error('你没有管理员权限'), { code: 'FORBIDDEN' });
      const config = await storeConfig.getAdmin();
      if (!this._active || sequence !== this._requestSequence) return;
      this.setData({ loading: false, config, form: form(config) });
    } catch (error) {
      if (!this._active || sequence !== this._requestSequence) return;
      this.setData({ loading: false, config: null, form: null, error: error.message || '加载失败' });
    }
  },
  onInput(event) { this.setData({ [`form.${event.currentTarget.dataset.field}`]: event.detail.value }); },
  onSwitch(event) { this.setData({ [`form.${event.currentTarget.dataset.field}`]: event.detail.value }); },
  value() {
    const value = this.data.form; const latitude = value.latitude.trim(); const longitude = value.longitude.trim();
    if ((latitude && !longitude) || (!latitude && longitude)) throw new Error('经纬度必须同时填写');
    return { name: value.name.trim(), address: value.address.trim(), phone: value.phone.trim(),
      businessHours: { open: value.open, close: value.close }, coordinates: latitude ? { latitude: Number(latitude), longitude: Number(longitude) } : null,
      pickupEnabled: value.pickupEnabled, deliveryEnabled: value.deliveryEnabled,
      minAdvanceHours: Number(value.minAdvanceHours), deliveryRadiusMeters: Math.round(Number(value.deliveryRadiusKm) * 1000),
      deliveryRateCentsPerStartedKm: Math.round(Number(value.deliveryRateYuan) * 100) };
  },
  async save() {
    if (this.data.saving) return; let value;
    try { value = this.value(); } catch (error) { return wx.showToast({ title: error.message, icon: 'none' }); }
    const summary = `${value.name}\n${value.businessHours.open}-${value.businessHours.close}\n自提：${value.pickupEnabled ? '开启' : '关闭'}，配送：${value.deliveryEnabled ? '开启' : '关闭'}`;
    const confirmation = await new Promise(resolve => wx.showModal({ title: '确认立即生效？', content: summary, confirmText: '确认保存', success: result => resolve(result.confirm), fail: () => resolve(false) }));
    if (!confirmation || !this._active) return;
    const sequence = (this._requestSequence || 0) + 1;
    this._requestSequence = sequence;
    this.setData({ saving: true });
    try {
      const config = await storeConfig.update(value, this.data.config.version);
      if (!this._active || sequence !== this._requestSequence) return;
      this.setData({ saving: false, config, form: form(config) });
      wx.showToast({ title: '已保存并生效', icon: 'success' });
    } catch (error) {
      if (!this._active || sequence !== this._requestSequence) return;
      this.setData({ saving: false });
      wx.showToast({ title: error.message || '保存失败', icon: 'none' });
      if (error.code === 'STORE_CONFIG_CONFLICT') this.load();
    }
  }
});
