'use strict';

const { callCloud } = require('./cloud');

function call(action, data, client = wx) {
  return callCloud(client, 'benefitService', { ...data, action }).then(response => {
    const result = response && response.result;
    if (!result || result.success !== true) {
      const error = new Error(result && result.errMsg || '营销操作失败');
      error.code = result && result.code || 'MARKETING_SERVICE_ERROR';
      throw error;
    }
    return result.data;
  });
}

function adjustScores(targetOpenid, delta, reason, client = wx) {
  return call('adjust', { targetOpenid, delta, reason }, client);
}

function redeemBenefit(benefitCode, client = wx) {
  return call('redeemBenefit', { benefitCode }, client);
}

async function ops(action, fields = {}, client = wx) {
  const data = await call('ops.' + action, fields, client);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('营销服务返回异常');
  return data;
}

module.exports = { adjustScores, redeemBenefit, ops };
