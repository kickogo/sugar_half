'use strict';

const ACCESS_ERRORS = ['FORBIDDEN', 'UNAUTHORIZED', 'STAFF_FORBIDDEN', 'STAFF_DISABLED'];

function confirmAction(options) {
  return new Promise((resolve, reject) => wx.showModal({
    ...options,
    confirmColor: '#ad304c',
    success: resolve,
    fail: () => reject(new Error('确认框打开失败，请重试'))
  }));
}

// 设置和公示表单都在返回页面时重验权限。弹窗、请求和回调只属于打开时的页面。
function settingsPage({ initial, getCapabilities, read }) {
  const empty = () => ({
    ...initial(), state: 'loading', error: '', authorized: false, submitting: false,
    capabilityState: 'idle', capabilityError: ''
  });
  return {
    data: empty(),

    onLoad() {
      this._active = true;
      this._sequence = 0;
      return this.load();
    },

    onShow() {
      if (this._active) return;
      this._active = true;
      return this.load();
    },

    onHide() {
      this._active = false;
      this._sequence++;
      this.setData(empty());
    },

    onUnload() { this.onHide(); },

    current(sequence) { return this._active && this._sequence === sequence; },

    canEdit() {
      return this._active && this.data.authorized && this.data.state === 'ready' && !this.data.submitting;
    },

    revoke() {
      const sequence = ++this._sequence;
      const error = '你没有管理员权限';
      this.setData({ ...empty(), state: 'error', error, capabilityState: 'error', capabilityError: error });
      wx.showToast({ title: error, icon: 'none' });
      wx.navigateBack({
        delta: 1,
        fail: () => { if (this.current(sequence)) wx.switchTab({ url: '/pages/my/my' }); }
      });
    },

    async load() {
      if (!this._active || this.data.submitting) return;
      const sequence = ++this._sequence;
      this.setData({ ...empty(), capabilityState: 'loading' });
      try {
        const access = await getCapabilities();
        if (!this.current(sequence)) return;
        if (!access || access.canUseStaffWorkbench !== true || !['admin', 'super_admin'].includes(access.role)) return this.revoke();
        const data = await read();
        if (!this.current(sequence)) return;
        this.setData({ ...data, state: 'ready', authorized: true, capabilityState: 'ready' });
      } catch (error) {
        if (!this.current(sequence)) return;
        if (ACCESS_ERRORS.includes(error.code)) return this.revoke();
        const message = error.message || '加载失败，请重试';
        this.setData({ state: 'error', error: message, capabilityState: 'error', capabilityError: message });
      }
    },

    async submit({ confirmation, verify, write, message }) {
      if (!this.canEdit()) return;
      const sequence = this._sequence;
      this.setData({ submitting: true });
      try {
        const result = confirmation ? await confirmAction(confirmation) : { confirm: true };
        if (!this.current(sequence) || !result.confirm) return;
        if (verify) {
          await verify();
          if (!this.current(sequence)) return;
        }
        const patch = await write(result);
        if (!this.current(sequence)) return;
        this.setData(patch);
        wx.showToast({ title: message, icon: 'success' });
      } catch (error) {
        if (!this.current(sequence)) return;
        if (ACCESS_ERRORS.includes(error.code)) return this.revoke();
        wx.showToast({ title: error.message || '提交失败，请重试', icon: 'none' });
        if (error.code === 'STORE_CONFIG_CONFLICT') {
          this.setData({ submitting: false });
          return this.load();
        }
      } finally {
        if (this.current(sequence)) this.setData({ submitting: false });
      }
    }
  };
}

module.exports = { settingsPage };
