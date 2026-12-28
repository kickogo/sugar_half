'use strict';

// switchTab 不能附带查询参数。只在本次跳转传递意图，不写本地缓存或修改取货偏好。
let pending = null;

function requestAll() {
  const token = pending = {};
  return function cancel() {
    if (pending === token) pending = null;
  };
}

function consumeAll() {
  const requested = !!pending;
  pending = null;
  return requested;
}

module.exports = { requestAll, consumeAll };
