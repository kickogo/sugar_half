'use strict';
const service = require('../../services/public-content');

function formatDate(value) {
  if (!Number.isFinite(value)) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

Page({
  data: { state: 'loading', error: '', notice: null },
  onLoad() { this.load(); },
  load() {
    this.setData({ state: 'loading', error: '', notice: null });
    return service.notice().then(data => this.setData({
      state: data.notice ? 'ready' : 'empty',
      notice: data.notice ? { ...data.notice, publishedAtText: formatDate(data.notice.publishedAt) } : null
    }))
      .catch(error => this.setData({ state: 'error', error: error.message, notice: null }));
  },
  onRetry() { this.load(); }
});
