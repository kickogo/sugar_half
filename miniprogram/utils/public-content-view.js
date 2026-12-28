'use strict';

// 公示日期随门店采用北京时间，不受设备时区影响。
function formatPublishedAt(value) {
  if (!Number.isFinite(value) || value <= 0) return '';
  const date = new Date(value + 8 * 3600000);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}

function contentPage({ initial, read, failure }) {
  return {
    data: { ...initial },

    onLoad() { return this.onShow(); },

    onShow() {
      if (this._viewToken) return;
      this._viewToken = {};
      // 只补发离开时被中断的请求，从大图预览返回时保留已读内容。
      if (this.data.state === 'loading') return this.load();
    },

    onHide() { this._viewToken = null; },

    onUnload() { this.onHide(); },

    onRetry() {
      if (this.data.state === 'error') return this.load();
    },

    async load() {
      if (!this._viewToken) return;
      const request = this._viewToken = {};
      this.setData(initial);
      let patch;
      try {
        patch = await read();
      } catch {
        patch = failure;
      }
      if (this._viewToken === request) this.setData(patch);
    }
  };
}

module.exports = { contentPage, formatPublishedAt };
