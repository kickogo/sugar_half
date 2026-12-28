'use strict';

// 底栏允许在购物车写入结束前切页。只等已发出的写入，失败也要查回实际购物车。
const pending = new Set();

function trackCartWrite(write) {
  const settled = write.then(() => pending.delete(settled), () => pending.delete(settled));
  pending.add(settled);
  return write;
}

function pendingCartWrites() {
  return pending.size ? Promise.all(Array.from(pending)) : null;
}

// 角标统计所有商品的件数，与结算时勾选的件数分开。
function showCartCount(client, rows) {
  const count = rows.reduce((sum, item) => (
    sum + (item && Number.isSafeInteger(item.quantity) && item.quantity > 0 ? item.quantity : 0)
  ), 0);
  const index = 3;
  if (count && typeof client.setTabBarBadge === 'function') {
    client.setTabBarBadge({ index, text: count > 99 ? '99+' : String(count) });
  } else if (!count && typeof client.removeTabBarBadge === 'function') {
    client.removeTabBarBadge({ index });
  }
  return count;
}

module.exports = { trackCartWrite, pendingCartWrites, showCartCount };
