'use strict';

const { callCloud } = require('./cloud');

function balance(client = wx) {
  return callCloud(client, 'getUserInfo', {});
}

function listStore(cursor, client = wx) {
  return callCloud(client, 'benefitService', { action: 'listStore', cursor, pageSize: 20 });
}

function listBenefits(cursor, client = wx) {
  return callCloud(client, 'benefitService', { action: 'listBenefits', cursor, pageSize: 20 });
}

function redeem(scoreItemId, requestId, client = wx) {
  return callCloud(client, 'benefitService', { action: 'redeem', scoreItemId, requestId });
}

module.exports = { balance, listStore, listBenefits, redeem };
