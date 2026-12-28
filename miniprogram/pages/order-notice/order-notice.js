'use strict';

const service = require('../../services/public-content');
const { contentPage, formatPublishedAt } = require('../../utils/public-content-view');

Page(contentPage({
  initial: { state: 'loading', error: '', notice: null },
  failure: { state: 'error', error: '下单须知暂时无法加载' },

  async read() {
    const { notice } = await service.notice();
    if (!notice) return { state: 'empty' };
    return {
      state: 'ready',
      notice: { ...notice, publishedAtText: formatPublishedAt(notice.publishedAt) }
    };
  }
}));
