'use strict';
const cloud = require('./mini-sdk');
const {getMember} = require('./club-common');
cloud.init({ env:cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = cloud.protect(async () => {
  const openid = cloud.getWXContext().OPENID;
  if (!openid) return {success:false,code:'UNAUTHENTICATED',errMsg:'请先登录'};
  try {
    const member = await getMember(db,openid,Date.now());
    return {success:true,data:{scores:member.scores,isVIP:member.isVIP === true}};
  } catch (_) {
    return {success:false,code:'PROFILE_UNAVAILABLE',errMsg:'暂时无法读取积分'};
  }
});
