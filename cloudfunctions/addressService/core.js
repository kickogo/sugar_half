'use strict';

const MAX_ADDRESSES = 10;

class BusinessError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BusinessError';
    this.code = code;
  }
}

function cleanString(value, field, min, max, optional = false) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string') throw new BusinessError('INVALID_ARGUMENT', `${field}无效`);
  const cleaned = value.trim();
  if (optional && cleaned === '') return '';
  if (cleaned.length < min || cleaned.length > max || /[\u0000-\u001f\u007f]/.test(cleaned)) {
    throw new BusinessError('INVALID_ARGUMENT', `${field}无效`);
  }
  return cleaned;
}

function validateId(value) {
  return cleanString(value, '地址 ID', 1, 64);
}

function validateVersion(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new BusinessError('INVALID_ARGUMENT', '地址版本无效');
  }
  return value;
}

function normalizeDefaultFlag(value) {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new BusinessError('INVALID_ARGUMENT', '默认地址标记无效');
  return value;
}

function normalizeCoordinates(value) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BusinessError('INVALID_ARGUMENT', '地址坐标无效');
  }
  const latitude = Number(value.latitude);
  const longitude = Number(value.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new BusinessError('INVALID_ARGUMENT', '地址坐标无效');
  }
  return { latitude, longitude };
}

function normalizeAddress(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BusinessError('INVALID_ARGUMENT', '请填写完整收货地址');
  }
  const phone = cleanString(input.phone, '手机号', 1, 20);
  if (!/^1[3-9]\d{9}$/.test(phone)) {
    throw new BusinessError('INVALID_PHONE', '请输入有效的中国大陆手机号');
  }
  return {
    name: cleanString(input.name, '收货人', 1, 40),
    phone,
    province: cleanString(input.province, '省份', 1, 30),
    city: cleanString(input.city, '城市', 1, 30),
    district: cleanString(input.district, '区县', 1, 30),
    street: cleanString(input.street, '街道', 1, 60, true),
    detail: cleanString(input.detail, '详细地址', 2, 120),
    coordinates: normalizeCoordinates(input.coordinates)
  };
}

function publicAddress(document) {
  if (!document) return null;
  return {
    _id: document._id,
    addressId: document._id,
    name: document.name,
    phone: document.phone,
    province: document.province,
    city: document.city,
    district: document.district,
    street: document.street || '',
    detail: document.detail,
    coordinates: document.coordinates || null,
    isDefault: Boolean(document.isDefault),
    version: document.version,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt
  };
}

module.exports = {
  BusinessError,
  MAX_ADDRESSES,
  normalizeAddress,
  normalizeDefaultFlag,
  publicAddress,
  validateId,
  validateVersion
};
