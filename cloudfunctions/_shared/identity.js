'use strict';

const { AppError } = require('./errors');
const { digest } = require('./audit');

const ROLES = Object.freeze(['customer', 'admin', 'super_admin']);
const UNTRUSTED_IDENTITY_FIELDS = Object.freeze(['_openid', 'openid', 'OPENID', 'role', 'isAdmin']);

function identityOverrides(event) {
  if (!event || typeof event !== 'object') return [];
  return UNTRUSTED_IDENTITY_FIELDS.filter(field => Object.prototype.hasOwnProperty.call(event, field));
}

async function resolvePrincipal(options) {
  const { cloud, event, roleStore, onSecurityEvent } = options || {};
  const forgedFields = identityOverrides(event);
  const context = cloud && typeof cloud.getWXContext === 'function' ? cloud.getWXContext() : null;
  const openid = context && typeof context.OPENID === 'string' ? context.OPENID.trim() : '';
  if (!openid) throw new AppError('UNAUTHENTICATED');
  if (forgedFields.length) {
    if (typeof onSecurityEvent === 'function') {
      await onSecurityEvent({ type: 'IDENTITY_OVERRIDE_REJECTED', actorHash: digest(openid), fields: forgedFields });
    }
    throw new AppError('FORBIDDEN');
  }
  const roleRecord = roleStore && typeof roleStore.findByOpenid === 'function'
    ? await roleStore.findByOpenid(openid)
    : null;
  const role = roleRecord && ROLES.includes(roleRecord.role) ? roleRecord.role : 'customer';
  return { openid, role };
}

function requireRole(principal, allowed) {
  const roles = Array.isArray(allowed) ? allowed : [allowed];
  if (!principal || !ROLES.includes(principal.role) || !roles.includes(principal.role)) {
    throw new AppError('FORBIDDEN');
  }
  return principal;
}

module.exports = { ROLES, UNTRUSTED_IDENTITY_FIELDS, identityOverrides, resolvePrincipal, requireRole };
