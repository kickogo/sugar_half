'use strict';
const { callCloud } = require('./cloud');

const MESSAGES = { FORBIDDEN: '你没有管理员权限', INVALID_ARGUMENT: '提交内容无效', INVALID_INVITE: '邀请码无效', INVITE_EXPIRED: '邀请已过期', INVITE_ALREADY_USED: '邀请已使用或已撤销', INVITE_STATE_CONFLICT: '邀请状态已变化，请刷新', ALREADY_ADMIN: '当前账号已是管理员', ROLE_STATE_CONFLICT: '账号权限数据异常，请联系管理员', CANNOT_REVOKE_SELF: '不能撤销自己的管理员权限', LAST_ADMIN_PROTECTED: '必须至少保留一名管理员', ADMIN_STATE_CONFLICT: '管理员状态已变化，请刷新', INTERNAL_ERROR: '管理员服务暂时不可用' };
function error(code, message) { const value = new Error(MESSAGES[code] || message || MESSAGES.INTERNAL_ERROR); value.code = code; return value; }
function call(action, data = {}) {
  return callCloud(wx, 'adminRoleService', { action, ...data }).then(response => {
    const result = response && response.result;
    if (!result || result.success !== true) throw error(result && result.code || 'INTERNAL_ERROR', result && result.errMsg);
    return result.data;
  }).catch(cause => { throw cause && cause.code ? cause : error('INTERNAL_ERROR'); });
}
module.exports = {
  listAdmins: () => call('listAdmins'), listInvites: () => call('listInvites'),
  createInvite: displayName => call('createInvite', { displayName }),
  revokeInvite: (inviteId, expectedVersion) => call('revokeInvite', { inviteId, expectedVersion }),
  redeemInvite: code => call('redeemInvite', { code }),
  revokeAdmin: (adminId, reason, expectedVersion) => call('revokeAdmin', { adminId, reason, expectedVersion })
};
