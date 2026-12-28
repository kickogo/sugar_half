'use strict';

const env = 'to-sweet-lmz01-d3g25b224a33bd198';
const appId = 'wxb837d64ee9008b93';
const bucket = 'sugar-half-mp';
const functions = Object.freeze([
  "accountService",
  "addressService",
  "adminRoleService",
  "benefitService",
  "catalogAdminService",
  "getCartList",
  "getGoodsDetail",
  "getGoodsList",
  "getRecommendGoods",
  "getUserInfo",
  "orderService",
  "publicContentService",
  "storeConfigService",
  "syncCart"
]);

function call(runtime, options) {
  if (!functions.includes(options.name)) throw new Error('Unknown mini program function');
  return runtime.cloud.callFunction({
    ...options, name: 'mp_' + options.name, config: { env }
  });
}

function ownsFile(id, folder) {
  const prefix = 'cloud://' + env + '.' + bucket + '/';
  if (typeof id !== 'string' || !id.startsWith(prefix)) return false;
  const rest = id.slice(prefix.length);
  const match = /^(avatars|product-images|content)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)$/.exec(rest);
  return Boolean(match && (!folder || folder === match[1]));
}

module.exports = { env, appId, bucket, functions, call, ownsFile };
