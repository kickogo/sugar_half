'use strict';

const ENV_ID = 'to-sweet-lmz01-d3g25b224a33bd198';
const FUNCTIONS = Object.freeze([
  'getCartList', 'getRecommendGoods', 'syncCart', 'getGoodsList', 'getGoodsDetail',
  'getUserInfo', 'accountService', 'addressService', 'benefitService', 'orderService',
  'adminRoleService', 'catalogAdminService', 'publicContentService', 'storeConfigService'
]);

// 全部使用 app.js 初始化的环境。写入可能已生效，禁止自动重试或切换到旧函数。
function callCloud(client, name, data) {
  if (!FUNCTIONS.includes(name)) return Promise.reject(new Error('未登记的云函数'));
  if (!client || !client.cloud || typeof client.cloud.callFunction !== 'function') {
    return Promise.reject(new Error('当前微信版本不支持云开发'));
  }
  const request = { name: 'mp_' + name };
  if (data !== undefined) request.data = data;
  try {
    return client.cloud.callFunction(request);
  } catch (error) {
    return Promise.reject(error);
  }
}

module.exports = { ENV_ID, callCloud };
