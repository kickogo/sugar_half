'use strict';

const DEFAULT_CONFIG = Object.freeze({
  _id: 'primary', version: 0, name: 'Tosweet 甜序蛋糕（木渎花样城店）',
  address: '苏州市吴中区木渎镇花样城', phone: '', timezone: 'Asia/Shanghai',
  businessHours: { open: '09:00', close: '21:00' }, coordinates: null,
  pickupEnabled: true, deliveryEnabled: true, minAdvanceHours: 24,
  deliveryRadiusMeters: 30000, deliveryRateCentsPerStartedKm: 300
});

function businessError(code, message) { return Object.assign(new Error(message), { code }); }
function text(value, field, max, required = true) {
  if ((!required && (value === undefined || value === null || value === ''))) return '';
  if (typeof value !== 'string' || value !== value.trim() || !value || Array.from(value).length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw businessError('INVALID_ARGUMENT', `${field}无效`);
  }
  return value;
}
function integer(value, field, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw businessError('INVALID_ARGUMENT', `${field}无效`);
  return value;
}
function time(value, field) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) throw businessError('INVALID_ARGUMENT', `${field}无效`);
  return value;
}
function exactKeys(value, allowed, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) throw businessError('INVALID_ARGUMENT', `${field}无效`);
}
function normalize(input) {
  exactKeys(input, ['name', 'address', 'phone', 'businessHours', 'coordinates', 'pickupEnabled', 'deliveryEnabled',
    'minAdvanceHours', 'deliveryRadiusMeters', 'deliveryRateCentsPerStartedKm'], '门店配置');
  const hours = input && input.businessHours;
  exactKeys(hours, ['open', 'close'], '营业时间');
  const open = time(hours && hours.open, '开始营业时间');
  const close = time(hours && hours.close, '结束营业时间');
  if (open >= close) throw businessError('INVALID_ARGUMENT', '结束营业时间必须晚于开始时间');
  const openMinutes = Number(open.slice(0, 2)) * 60 + Number(open.slice(3, 5));
  const closeMinutes = Number(close.slice(0, 2)) * 60 + Number(close.slice(3, 5));
  if (closeMinutes - openMinutes < 60) throw businessError('INVALID_ARGUMENT', '营业时段至少需要 1 小时');
  if (input.coordinates !== null) exactKeys(input.coordinates, ['latitude', 'longitude'], '门店坐标');
  const coordinates = input.coordinates === null ? null : {
    latitude: Number(input.coordinates && input.coordinates.latitude),
    longitude: Number(input.coordinates && input.coordinates.longitude)
  };
  if (coordinates && (!Number.isFinite(coordinates.latitude) || coordinates.latitude < -90 || coordinates.latitude > 90
    || !Number.isFinite(coordinates.longitude) || coordinates.longitude < -180 || coordinates.longitude > 180)) {
    throw businessError('INVALID_ARGUMENT', '门店坐标无效');
  }
  if (typeof input.pickupEnabled !== 'boolean' || typeof input.deliveryEnabled !== 'boolean'
    || (!input.pickupEnabled && !input.deliveryEnabled)) throw businessError('INVALID_ARGUMENT', '至少启用一种履约方式');
  if (input.deliveryEnabled && !coordinates) throw businessError('INVALID_ARGUMENT', '启用配送前必须填写门店坐标');
  const phone = text(input.phone, '联系电话', 30, false);
  if (phone && !/^[0-9+()\-\s]{6,30}$/.test(phone)) throw businessError('INVALID_ARGUMENT', '联系电话格式无效');
  return {
    name: text(input.name, '门店名称', 60), address: text(input.address, '门店地址', 120), phone,
    timezone: 'Asia/Shanghai', businessHours: { open, close }, coordinates,
    pickupEnabled: input.pickupEnabled, deliveryEnabled: input.deliveryEnabled,
    minAdvanceHours: integer(input.minAdvanceHours, '最少提前小时', 0, 720),
    deliveryRadiusMeters: integer(input.deliveryRadiusMeters, '配送半径', 1000, 100000),
    deliveryRateCentsPerStartedKm: integer(input.deliveryRateCentsPerStartedKm, '每公里配送费', 0, 100000)
  };
}
function project(document) {
  const source = document || DEFAULT_CONFIG;
  return { ...DEFAULT_CONFIG, ...source, _id: 'primary', businessHours: { ...DEFAULT_CONFIG.businessHours, ...(source.businessHours || {}) },
    coordinates: source.coordinates ? { latitude: Number(source.coordinates.latitude), longitude: Number(source.coordinates.longitude) } : null,
    version: Number.isSafeInteger(source.version) ? source.version : 0 };
}
function publicConfig(document) {
  const value = project(document);
  const { updatedBy, createdBy, updatedByHash, createdByHash, ...safe } = value;
  return safe;
}

module.exports = { DEFAULT_CONFIG, businessError, normalize, project, publicConfig };
