'use strict';

function error(code, message) { return Object.assign(new Error(message), { code }); }
function text(value, field, max, required = true) {
  if (!required && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || value !== value.trim() || !value || Array.from(value).length > max || /[\u0000-\u001f\u007f]/.test(value)) throw error('INVALID_ARGUMENT', `${field}无效`);
  return value;
}
function inviteCode(value) {
  if (typeof value !== 'string') throw error('INVALID_INVITE', '邀请码无效');
  const normalized = value.trim().toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z2-9]{20}$/.test(normalized)) throw error('INVALID_INVITE', '邀请码无效');
  return normalized;
}
function roleName(role) { return role.displayName || `管理员 ${String(role._id || '').slice(-4) || '账号'}`; }

module.exports = { error, inviteCode, roleName, text };
