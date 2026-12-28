const { callCloud } = require('./cloud');
function refundRequestId(prefix = 'refund') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function call(client, data) {
  return callCloud(client, 'orderService', data).then(response => {
    const result = response && response.result;
    if (!result || !result.success) {
      const error = new Error(result && result.errMsg || '退款服务暂时不可用');
      error.code = result && result.code || 'REFUND_SERVICE_ERROR';
      throw error;
    }
    return result.data;
  });
}

function requestWholeRefund(options) {
  return call(options.client || wx, {
    action: 'refund.request',
    orderId: options.orderId,
    requestId: options.requestId,
    reason: options.reason || undefined
  });
}

function loadRefund(options) {
  return call(options.client || wx, { action: 'refund.detail', orderId: options.orderId });
}

module.exports = { call, loadRefund, refundRequestId, requestWholeRefund };
