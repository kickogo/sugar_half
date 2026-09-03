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
  data: { state: 'loading', error: '', licenses: [] },
  onLoad() { this.load(); },
  load() {
    this.setData({ state: 'loading', error: '', licenses: [] });
    return service.licenses().then(data => {
      const licenses = Array.isArray(data.licenses)
        ? data.licenses.map(item => ({ ...item, publishedAtText: formatDate(item.publishedAt) })) : [];
      this.setData({ state: licenses.length ? 'ready' : 'empty', licenses });
    }).catch(error => this.setData({ state: 'error', error: error.message, licenses: [] }));
  },
  onRetry() { this.load(); },
  onPreview(event) {
    const current = event.currentTarget.dataset.url;
    wx.previewImage({ current, urls: this.data.licenses.map(item => item.imageFileId) });
  }
});
