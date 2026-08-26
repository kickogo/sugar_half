'use strict';

const crypto = require('crypto');

const BENEFIT_STATUS = Object.freeze({ ACTIVE: 'ACTIVE', USED: 'USED', EXPIRED: 'EXPIRED', REVOKED: 'REVOKED' });

function integer(value, fallback = 0) {
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

function normalizeItem(item) {
  if (!item || typeof item !== 'object') return null;
  const requiredScores = integer(item.requiredScores, -1);
  const stock = integer(item.stock, -1);
  if (!item._id || !item.title || requiredScores <= 0 || stock < 0) return null;
  return {
    _id: String(item._id), title: String(item.title), desc: String(item.desc || ''),
    imageUrl: String(item.imageUrl || ''), requiredScores, stock,
    redeemCount: integer(item.redeemCount), status: item.status === 1 ? 1 : 0,
    expireTime: Number.isFinite(item.expireTime) ? item.expireTime : null
  };
}

function makeRequestId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value)) {
    return null;
  }
  return value;
}

function makeBenefitCode(openid, requestId, now = Date.now()) {
  return `TS${now.toString(36).toUpperCase()}${crypto.createHash('sha256').update(`${openid}:${requestId}:${now}`).digest('hex').slice(0, 12).toUpperCase()}`;
}

function effectiveStatus(benefit, now = Date.now()) {
  if (!benefit) return null;
  if (benefit.status === BENEFIT_STATUS.ACTIVE && Number.isFinite(benefit.expiresAt) && benefit.expiresAt <= now) return BENEFIT_STATUS.EXPIRED;
  return benefit.status;
}

function validateAdjustment(delta, reason) {
  return Number.isInteger(delta) && delta !== 0 && Math.abs(delta) <= 1000000 && typeof reason === 'string' && reason.trim().length >= 2 && reason.length <= 200;
}

function pageSize(value) {
  if (value == null) return 20;
  return Number.isInteger(value) && value >= 1 && value <= 50 ? value : null;
}

function encodeCursor(item) {
  return Buffer.from(JSON.stringify({ id: item._id }), 'utf8').toString('base64');
}

function decodeCursor(value) {
  if (value == null || value === '') return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
    if (!parsed || typeof parsed.id !== 'string' || !parsed.id) throw new Error('invalid');
    return parsed.id;
  } catch (_) { return null; }
}

function encodeBenefitCursor(item) {
  return Buffer.from(JSON.stringify({ createdAt: Number(item.createdAt) || 0, id: item._id }), 'utf8').toString('base64');
}

function decodeBenefitCursor(value) {
  if (value == null || value === '') return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
    if (!Number.isFinite(parsed.createdAt) || typeof parsed.id !== 'string' || !parsed.id) throw new Error('invalid');
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch (_) { return null; }
}

module.exports = { BENEFIT_STATUS, normalizeItem, makeRequestId, makeBenefitCode, effectiveStatus, validateAdjustment, pageSize, encodeCursor, decodeCursor, encodeBenefitCursor, decodeBenefitCursor };
