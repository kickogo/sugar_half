'use strict';

const service = require('../../services/public-content');
const { contentPage, formatPublishedAt } = require('../../utils/public-content-view');

Page({
  ...contentPage({
    initial: { state: 'loading', error: '', licenses: [] },
    failure: { state: 'error', error: '经营证照暂时无法加载' },

    async read() {
      const { licenses } = await service.licenses();
      return {
        state: licenses.length ? 'ready' : 'empty',
        licenses: licenses.map(item => ({
          ...item, publishedAtText: formatPublishedAt(item.publishedAt), imageFailed: false
        }))
      };
    }
  }),

  onImageError(event) { this.setImageFailed(event, true); },

  onRetryImage(event) { this.setImageFailed(event, false); },

  setImageFailed(event, failed) {
    if (!this._viewToken || this.data.state !== 'ready') return;
    const { index, url } = event.currentTarget.dataset;
    const item = this.data.licenses[index];
    if (!item || item.imageFileId !== url || item.imageFailed === failed) return;
    this.setData({ [`licenses[${index}].imageFailed`]: failed });
  },

  onPreview(event) {
    if (!this._viewToken || this.data.state !== 'ready') return;
    const current = event.currentTarget.dataset.url;
    const urls = this.data.licenses.map(item => item.imageFileId);
    if (!urls.includes(current)) return;
    const request = this._viewToken;
    wx.previewImage({
      current, urls,
      fail: () => {
        if (request === this._viewToken) {
          wx.showToast({ title: '原图暂时无法打开，请稍后重试', icon: 'none' });
        }
      }
    });
  }
});
