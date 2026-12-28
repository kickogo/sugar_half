'use strict';

const { formatOrder, formatRefund, mergeUnique } = require('./format');

const lists = {
  order: {
    items: 'orders', format: formatOrder,
    fetch: (service, status, cursor) => service.listOrders({ status, cursor, pageSize: 20 })
  },
  refund: {
    items: 'refunds', format: formatRefund,
    fetch: (service, status, cursor) => service.listRefunds({ status, cursor, limit: 20 })
  }
};

function listState(type, state = 'idle') {
  return {
    [lists[type].items]: [],
    [type + 'State']: state,
    [type + 'Error']: '',
    [type + 'LoadMoreError']: '',
    [type + 'Cursor']: null,
    [type + 'HasMore']: true,
    [type + 'LoadingMore']: false
  };
}

async function loadList(page, service, type, reset) {
  const { data } = page;
  if (!page._pageActive || !data.authorized) return;
  const cursor = reset ? null : data[type + 'Cursor'];
  if (!reset && (!cursor || data[type + 'LoadingMore'] || !data[type + 'HasMore'])) return;

  // 订单与退款各自计数。切换筛选、隐藏页面或重新鉴权都会使旧请求失效。
  const key = '_' + type + 'Sequence';
  const sequence = ++page[key];
  const current = () => page._pageActive && page.data.authorized && sequence === page[key];
  const { items, format, fetch } = lists[type];
  page.setData(reset ? listState(type, 'loading') : {
    [type + 'LoadingMore']: true, [type + 'LoadMoreError']: ''
  });
  try {
    const result = await fetch(service, data[type + 'Status'], cursor);
    if (!current()) return;
    const incoming = result[items].map(format);
    const rows = reset ? incoming : mergeUnique(page.data[items], incoming, type + 'Id');
    page.setData({
      [items]: rows,
      [type + 'State']: rows.length ? 'success' : 'empty',
      [type + 'Cursor']: result.nextCursor,
      [type + 'HasMore']: Boolean(result.hasMore && result.nextCursor && result.nextCursor !== cursor),
      [type + 'LoadingMore']: false
    });
  } catch (error) {
    if (!current()) return;
    if (service.isAccessError(error)) return page.revokeAndExit(error.message);
    const message = error && error.message || '列表加载失败，请重试';
    page.setData(reset ? {
      ...listState(type, 'error'), [type + 'Error']: message
    } : {
      [type + 'LoadingMore']: false, [type + 'LoadMoreError']: message
    });
  }
}

module.exports = { listState, loadList };
