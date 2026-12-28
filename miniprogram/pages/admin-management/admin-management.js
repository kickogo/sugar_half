'use strict';

const service = require('../../services/admin-role');
const staff = require('../../services/staff');

const INVITE_LABELS = { active: '待兑换', redeemed: '已兑换', revoked: '已撤销', expired: '已过期' };
const REVOKE_ERRORS = {
  INVITE_STATE_CONFLICT: '邀请状态已变更，已重新查询',
  ADMIN_STATE_CONFLICT: '管理员状态已变更，已重新查询',
  CANNOT_REVOKE_SELF: '不能撤销自己的权限',
  LAST_ADMIN_PROTECTED: '必须保留一名管理员'
};

function cleared(capabilityState, capabilityError = '') {
  return {
    capabilityState, capabilityError, authorized: false,
    admins: [], invites: [], displayName: '', creating: false, mutating: false, createdCode: ''
  };
}

function denied(error) {
  return error && (error.code === 'FORBIDDEN' || error.code === 'UNAUTHORIZED' || staff.isAccessError(error));
}

function checkRow(row, minimum) {
  if (!row || typeof row.id !== 'string' || !row.id || !Number.isSafeInteger(row.version) || row.version < minimum) {
    throw new Error('管理员数据不完整');
  }
  const displayName = typeof row.displayName === 'string' && row.displayName.trim() || '管理员';
  return { id: row.id, displayName, version: row.version };
}

function adminView(row) {
  return { ...checkRow(row, 0), role: row.role, isCurrent: row.isCurrent === true, canRevoke: row.role === 'admin' && row.isCurrent === false };
}

function inviteView(row) {
  const invite = checkRow(row, 1);
  if (!Object.prototype.hasOwnProperty.call(INVITE_LABELS, row.status)) throw new Error('邀请状态无效');
  return {
    ...invite,
    codeHint: typeof row.codeHint === 'string' ? row.codeHint.slice(-4) : '',
    status: row.status, statusText: INVITE_LABELS[row.status]
  };
}

function confirm(options) {
  return new Promise((resolve, reject) => wx.showModal({ ...options, success: resolve, fail: reject }));
}

function validText(value, maximum) {
  return value && Array.from(value).length <= maximum && !/[\u0000-\u001f\u007f]/.test(value);
}

Page({
  data: cleared('idle'),

  onLoad() {
    this._active = true;
    this._requestSequence = 0;
    this._skipFirstShow = true;
    return this.load();
  },

  onShow() {
    if (this._skipFirstShow) {
      this._skipFirstShow = false;
      return;
    }
    this._active = true;
    return this.load();
  },

  onHide() {
    this._skipFirstShow = false;
    this._active = false;
    this._requestSequence += 1;
    this.setData(cleared('idle'));
  },

  onUnload() { this.onHide(); },

  current(sequence) {
    return this._active && sequence === this._requestSequence;
  },

  revokeAndExit() {
    const sequence = ++this._requestSequence;
    const title = '已无管理员权限';
    this.setData(cleared('error', title));
    wx.showToast({ title, icon: 'none' });
    wx.navigateBack({
      delta: 1,
      fail: () => { if (this.current(sequence)) wx.switchTab({ url: '/pages/my/my' }); }
    });
  },

  async load() {
    if (!this._active || this.data.creating || this.data.mutating) return;
    const sequence = ++this._requestSequence;
    this.setData(cleared('loading'));
    try {
      const capability = await staff.getCapabilities();
      if (!this.current(sequence)) return;
      if (!capability || capability.canUseStaffWorkbench !== true || capability.role !== 'super_admin') return this.revokeAndExit();
      const [members, invitations] = await Promise.all([service.listAdmins(), service.listInvites()]);
      if (!this.current(sequence)) return;
      if (!Array.isArray(members.admins) || !Array.isArray(invitations.invites)) throw new Error('管理员列表无效');
      this.setData({
        capabilityState: 'success', authorized: true,
        admins: members.admins.map(adminView), invites: invitations.invites.map(inviteView)
      });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit();
      this.setData(cleared('error', '暂时无法加载管理员和邀请记录'));
    }
  },

  canChange() {
    return this._active && this.data.authorized && !this.data.creating && !this.data.mutating && !this.data.createdCode;
  },

  onNameInput(event) {
    if (this.canChange()) this.setData({ displayName: event.detail.value });
  },

  async createInvite() {
    if (!this.canChange()) return;
    const displayName = this.data.displayName.trim();
    if (!validText(displayName, 40)) return wx.showToast({ title: '请填写 1 至 40 字的名称', icon: 'none' });
    const sequence = ++this._requestSequence;
    this.setData({ creating: true });
    try {
      const result = await service.createInvite(displayName);
      if (!this.current(sequence)) return;
      if (!result || typeof result.code !== 'string' || !/^[A-Z2-9]{20}$/.test(result.code)) throw new Error('邀请码无效');
      // 仅在本次展示保留明文。关闭后重新读取列表，避免刷新失败丢失唯一一次展示。
      this.setData({ creating: false, createdCode: result.code, displayName });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit();
      wx.showToast({ title: '未确认创建结果，请核对邀请记录', icon: 'none' });
      this.setData({ creating: false });
      return this.load();
    }
  },

  copyCode() {
    if (!this._active || !this.data.authorized || !this.data.createdCode) return;
    const sequence = this._requestSequence;
    wx.setClipboardData({
      data: this.data.createdCode,
      fail: () => { if (this.current(sequence)) wx.showToast({ title: '复制失败，请重试', icon: 'none' }); }
    });
  },

  onShareAppMessage(options) {
    // 转发菜单和默认截图不应包含当前邀请码或成员信息。
    const imageUrl = '/image/icon/bakery.png';
    if (this._active && this.data.authorized && this.data.createdCode && options && options.from === 'button') {
      return { title: '邀请你成为店铺管理员', path: '/pages/admin-invite/admin-invite?code=' + encodeURIComponent(this.data.createdCode), imageUrl };
    }
    return { title: 'Tosweet 运营工作台', path: '/pages/staff-workbench/staff-workbench', imageUrl };
  },

  closeCode() {
    if (this._active && this.data.createdCode) return this.load();
  },

  revokeInvite(event) {
    const invite = this.data.invites.find(item => item.id === String(event.currentTarget.dataset.id));
    if (!invite || invite.status !== 'active') return;
    return this.confirmRevocation(invite, false);
  },

  revokeAdmin(event) {
    const admin = this.data.admins.find(item => item.id === String(event.currentTarget.dataset.id));
    if (!admin || !admin.canRevoke) return;
    return this.confirmRevocation(admin, true);
  },

  async confirmRevocation(target, isAdmin) {
    if (!this.canChange()) return;
    const sequence = ++this._requestSequence;
    this.setData({ mutating: true });
    let reason = '';
    try {
      if (isAdmin) {
        const input = await confirm({
          title: '填写撤销原因', editable: true,
          placeholderText: '必填，最多 120 字', confirmText: '下一步'
        });
        if (!this.current(sequence) || !input.confirm) return;
        reason = String(input.content || '').trim();
        if (!validText(reason, 120)) return wx.showToast({ title: '请填写 1 至 120 字的原因', icon: 'none' });
      }
      const result = await confirm({
        title: isAdmin ? '确认撤销权限？' : '确认撤销邀请？',
        content: target.displayName + (isAdmin ? ' 将立即失去所有运营权限。' : ' 的邀请码将立即失效。'),
        confirmText: '确认撤销', confirmColor: '#ad304c'
      });
      if (!this.current(sequence) || !result.confirm) return;
      const response = isAdmin
        ? await service.revokeAdmin(target.id, reason, target.version)
        : await service.revokeInvite(target.id, target.version);
      if (!this.current(sequence)) return;
      if (!response || (isAdmin ? response.adminId : response.inviteId) !== target.id) {
        throw new Error('撤销结果不明');
      }
      wx.showToast({ title: isAdmin ? '权限已撤销' : '邀请已撤销', icon: 'success' });
    } catch (error) {
      if (!this.current(sequence)) return;
      if (denied(error)) return this.revokeAndExit();
      const message = error && Object.prototype.hasOwnProperty.call(REVOKE_ERRORS, error.code) ? REVOKE_ERRORS[error.code] : '';
      wx.showToast({ title: message || '未确认撤销结果，请核对记录', icon: 'none' });
    } finally {
      if (this.current(sequence)) this.setData({ mutating: false });
    }
    return this.load();
  }
});
