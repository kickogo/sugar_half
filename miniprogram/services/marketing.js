'use strict';

const { callCloud } = require('./cloud');

function call(action, data, client = wx) {
  return callCloud(client, 'benefitService', { action, ...data }).then(response => {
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

module.exports = { adjustScores, redeemBenefit };
