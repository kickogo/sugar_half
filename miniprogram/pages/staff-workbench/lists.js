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

// 写入结果比之前发出的翻页请求更新。保留上一页的游标，避免旧响应回填刚移出的行。
function applyListChange(page, type, value, extra) {
  const { items, format } = lists[type];
  const id = type + 'Id';
  const updated = format(value);
  const status = page.data[type + 'Status'];
  const remove = status && updated.status !== status;
  const rows = page.data[items];
  const next = remove ? rows.filter(row => row[id] !== updated[id])
    : rows.map(row => row[id] === updated[id] ? updated : row);
  page['_' + type + 'Sequence'] += 1;
  page.setData({
    ...extra, [items]: next,
    [type + 'State']: next.length ? 'success' : 'empty',
    [type + 'LoadingMore']: false,
    [type + 'LoadMoreError']: ''
  });
  if (!next.length && page.data[type + 'HasMore']) {
    if (type === 'order') page.loadOrders(true);
    else page.loadRefunds(true);
  }
}

module.exports = { listState, loadList, applyListChange };
