const { callCloud } = require('./cloud');
function paymentRequestId(prefix = 'payment') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function cloudCall(client, data) {
  return callCloud(client, 'orderService', data).then(response => {
    const result = response && response.result;
    if (!result || !result.success) {
      const error = new Error(result && result.errMsg || '支付服务暂时不可用');
      error.code = result && result.code || 'PAYMENT_SERVICE_ERROR';
      throw error;
    }
    return result.data;
  });
}

function invokeRequestPayment(client, params, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = callback => value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const error = new Error('requestPayment:fail timeout');
      error.code = 'PAYMENT_CLIENT_TIMEOUT';
      reject(error);
    }, timeoutMs);
    try {
      client.requestPayment({
        ...params,
        success: finish(resolve),
        fail: finish(reject)
      });
    } catch (error) {
      finish(reject)(error);
    }
  });
}

function isUserCancellation(error) {
  return /cancel/i.test(String(error && (error.errMsg || error.message) || ''));
}

async function payOrder(options) {
  const client = options.client || wx;
  const createResult = await cloudCall(client, {
    action: 'payment.create',
    orderId: options.orderId,
    requestId: options.requestId
  });
  if (createResult.state === 'CONFIRMED') return createResult;

  let requestError = null;
  if (createResult.requestPayment) {
    try {
      await invokeRequestPayment(client, createResult.requestPayment, options.requestTimeoutMs);
    } catch (error) {
      requestError = error;
    }
  }

  let queryResult;
  try {
    queryResult = await cloudCall(client, {
      action: 'payment.query',
      orderId: options.orderId,
      attemptId: createResult.attemptId
    });
  } catch (_) {
    queryResult = { attemptId: createResult.attemptId, orderId: options.orderId, state: 'PENDING' };
  }
  if (queryResult.state === 'CONFIRMED' || queryResult.state === 'FAILED') return queryResult;
  if (requestError && isUserCancellation(requestError)) return { ...queryResult, state: 'CANCELLED' };
  return { ...queryResult, state: 'PENDING' };
}

module.exports = { cloudCall, invokeRequestPayment, isUserCancellation, payOrder, paymentRequestId };
