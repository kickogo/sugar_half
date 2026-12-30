'use strict';

const { callCloud } = require('./cloud');

async function call(action, args = {}, client = wx) {
  const response = await callCloud(client, 'benefitService', { action:'club.' + action, ...args });
  const result = response && response.result;
  if (action === 'summary' && result && ['FORBIDDEN_ACTION','CLUB_DISABLED'].includes(result.code)) return {enabled:false};
  if (!result || !result.success || !result.data) {
    throw Object.assign(new Error(result && result.errMsg || '会员服务暂不可用'), {code:result && result.code});
  }
  return result.data;
}

function write(action, args = {}, client = wx) {
  const requestId = 'club-' + Date.now() + '-' + Math.random().toString(36).slice(2,12);
  return call(action, {...args,requestId}, client);
}

module.exports = {
  summary: (client = wx) => call('summary', {}, client),
  collection: () => call('collection'),
  claimCollection: threshold => write('claimCollection',{threshold}),
  claim: offerId => write('claim',{offerId}),
  bindGift: (cardNo,pin) => write('bindGift',{cardNo,pin}),
  promo: code => write('promo',{code}),
  code: () => write('code'),
  verify: (token, client = wx) => write('verify',{token},client),
  ledger: cursor => call('ledger',{cursor,pageSize:20})
};
