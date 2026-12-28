'use strict';

const storeConfig = require('../../services/store-config');
const staff = require('../../services/staff');
const { settingsPage } = require('../../utils/ops-settings-page');

function storeView(config) {
  const { coordinates, businessHours, name, address, phone, pickupEnabled, deliveryEnabled } = config;
  return {
    config,
    form: {
      name, address, phone: phone || '', pickupEnabled, deliveryEnabled,
      open: businessHours.open, close: businessHours.close,
      latitude: coordinates ? String(coordinates.latitude) : '',
      longitude: coordinates ? String(coordinates.longitude) : '',
      minAdvanceHours: String(config.minAdvanceHours),
      deliveryRadiusKm: String(config.deliveryRadiusMeters / 1000),
      deliveryRateYuan: String(config.deliveryRateCentsPerStartedKm / 100)
    }
  };
}

// 按十进制位转换为米和分，不猜测空值或自动舍入多余的小数。
function units(input, digits, min, max, hint) {
  const text = input.trim();
  const [whole, fraction = ''] = text.split('.');
  if (!/^\d+(?:\.\d+)?$/.test(text) || fraction.length > digits) throw new Error(hint);
  const result = Number(whole + fraction.padEnd(digits, '0'));
  if (!Number.isSafeInteger(result) || result < min || result > max) throw new Error(hint);
  return result;
}

function minutes(value) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('请选择有效营业时间');
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

function coordinates(form) {
  const latitude = form.latitude.trim();
  const longitude = form.longitude.trim();
  if (!latitude && !longitude) {
    if (form.deliveryEnabled) throw new Error('开启配送需填写门店坐标');
    return null;
  }
  if (!latitude || !longitude) throw new Error('经纬度必须同时填写');
  const decimal = /^-?\d+(?:\.\d+)?$/;
  if (!decimal.test(latitude) || Math.abs(Number(latitude)) > 90) throw new Error('纬度应在 -90 到 90 之间');
  if (!decimal.test(longitude) || Math.abs(Number(longitude)) > 180) throw new Error('经度应在 -180 到 180 之间');
  return { latitude: Number(latitude), longitude: Number(longitude) };
}

Page({
  ...settingsPage({
    initial: () => ({ config: null, form: null }),
    getCapabilities: staff.getCapabilities,
    read: async () => storeView(await storeConfig.getAdmin())
  }),

  onInput(event) {
    if (!this.canEdit()) return;
    const field = event.currentTarget.dataset.field;
    const form = this.data.form;
    if (!Object.prototype.hasOwnProperty.call(form, field) || typeof event.detail.value !== typeof form[field]) return;
    this.setData({ [`form.${field}`]: event.detail.value });
  },

  value() {
    const form = this.data.form;
    const name = form.name.trim();
    const address = form.address.trim();
    const phone = form.phone.trim();
    if (!name || !address) throw new Error('请填写门店名称和地址');
    if (/[\u0000-\u001f\u007f]/.test(name + address + phone)) throw new Error('门店信息请勿换行');
    if (phone && !/^[0-9+()\-\s]{6,30}$/.test(phone)) throw new Error('请检查联系电话');
    if (minutes(form.close) - minutes(form.open) < 60) throw new Error('当天营业时长至少为 1 小时');
    if (!form.pickupEnabled && !form.deliveryEnabled) throw new Error('请至少开启一种取货方式');
    return {
      name, address, phone, coordinates: coordinates(form),
      pickupEnabled: form.pickupEnabled, deliveryEnabled: form.deliveryEnabled,
      businessHours: { open: form.open, close: form.close },
      minAdvanceHours: units(form.minAdvanceHours, 0, 0, 720, '提前小时应为 0 至 720 的整数'),
      deliveryRadiusMeters: units(form.deliveryRadiusKm, 3, 1000, 100000, '半径限 1 至 100 公里，最多三位小数'),
      deliveryRateCentsPerStartedKm: units(form.deliveryRateYuan, 2, 0, 100000, '费用限 0 至 1000 元，最多两位小数')
    };
  },

  save() {
    if (!this.canEdit()) return;
    let value;
    try {
      value = this.value();
    } catch (error) {
      return wx.showToast({ title: error.message, icon: 'none' });
    }
    const version = this.data.config.version;
    const summary = [
      value.name,
      `${value.businessHours.open}–${value.businessHours.close}，至少提前 ${value.minAdvanceHours} 小时`,
      value.pickupEnabled ? '自提已开启' : '自提已关闭',
      value.deliveryEnabled
        ? `配送半径 ${value.deliveryRadiusMeters / 1000} 公里，每公里 ${(value.deliveryRateCentsPerStartedKm / 100).toFixed(2)} 元`
        : '配送已关闭'
    ];
    return this.submit({
      confirmation: { title: '确认保存并立即生效？', content: summary.join('\n'), confirmText: '确认保存' },
      write: async () => storeView(await storeConfig.update(value, version)),
      message: '已保存并生效'
    });
  }
});
