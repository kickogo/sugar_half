'use strict';

const { callCloud } = require('./cloud');

function list({ category, keyword, cursor }, client = wx) {
  return callCloud(client, 'getGoodsList', { category, keyword, cursor, pageSize: 20 });
}

function detail(goodsId, client = wx) {
  return callCloud(client, 'getGoodsDetail', { goodsId });
}

module.exports = { list, detail };
