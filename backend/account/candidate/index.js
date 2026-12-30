'use strict';

const crypto = require('crypto');
const cloud = require('wx-server-sdk');
const {
  BusinessError,
  DEFAULT_PROFILE,
  normalizeProfileUpdate,
  maskPhone,
  phoneBindingCode,
  publicDeactivation,
  publicProfile
} = require('./core');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function fail(error) {
  const business = error instanceof BusinessError;
  const code = business ? error.code : 'INTERNAL_ERROR';
  console.error('[accountService] request failed', { code });
  return {
    success: false,
    code,
    errMsg: business ? error.message : '账号服务暂时不可用，请稍后重试'
  };
}

function isDuplicateKey(error) {
  const code = error && (error.code || error.errCode);
  const message = String(error && (error.message || error.errMsg) || '');
  return code === -502005 || code === 'DATABASE_DUPLICATE_KEY'
    || /duplicate|E11000|duplicate key/i.test(message);
}

async function ownedUser(openid) {
  const result = await db.collection('users').where({ _openid: openid }).limit(1).get();
  return (result.data || [])[0] || null;
}

async function getProfile(openid) {
  return { profile: publicProfile(await ownedUser(openid)) };
}

async function assertAccessibleAvatar(avatarUrl) {
  if (!avatarUrl) return;
  const result = await cloud.getTempFileURL({ fileList: [avatarUrl] });
  const file = result && Array.isArray(result.fileList) ? result.fileList[0] : null;
  if (!file || file.status !== 0 || typeof file.tempFileURL !== 'string' || !file.tempFileURL) {
    throw new BusinessError('INVALID_ARGUMENT', '头像必须是当前云环境中可访问的云文件');
  }
}

async function updateProfile(event, openid) {
  const update = normalizeProfileUpdate(event);
  if (Object.prototype.hasOwnProperty.call(update, 'avatarUrl')) {
    await assertAccessibleAvatar(update.avatarUrl);
  }
  return { profile: await saveOwnedProfile(openid, update) };
}

async function saveOwnedProfile(openid, update) {
  const current = await ownedUser(openid);
  const now = Date.now();
  if (current) {
    await db.collection('users').where({ _id: current._id, _openid: openid }).update({
      data: { ...update, updatedAt: now }
    });
    return publicProfile({ ...current, ...update, updatedAt: now });
  }
  const created = {
    _openid: openid, ...DEFAULT_PROFILE, ...update, isVIP: false, createdAt: now, updatedAt: now
  };
  try {
    await db.collection('users').add({ data: created });
    return publicProfile(created);
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    const raced = await ownedUser(openid);
    if (!raced) throw error;
    await db.collection('users').where({ _id: raced._id, _openid: openid }).update({
      data: { ...update, updatedAt: now }
    });
    return publicProfile({ ...raced, ...update, updatedAt: now });
  }
}

function phonePayload(result) {
  const info = result && (result.phoneInfo || result.phone_info);
  if (!info || typeof info !== 'object') {
    throw new BusinessError('PHONE_AUTH_INVALID', '微信未返回有效手机号，请重新授权');
  }
  const number = info.purePhoneNumber || info.pure_phone_number || info.phoneNumber || info.phone_number;
  const countryCode = info.countryCode || info.country_code || '';
  if (!maskPhone(number, countryCode)) {
    throw new BusinessError('PHONE_AUTH_INVALID', '微信未返回有效手机号，请重新授权');
  }
  return { phoneNumber: number, phoneCountryCode: String(countryCode) };
}

async function bindPhone(event, openid) {
  const unexpected = event && Object.keys(event).find(key => !['action', 'code'].includes(key));
  if (unexpected) throw new BusinessError('FORBIDDEN_FIELD', '手机号只能通过微信授权绑定');
  const code = phoneBindingCode(event && event.code);
  const getPhoneNumber = cloud.openapi && cloud.openapi.phonenumber && cloud.openapi.phonenumber.getPhoneNumber;
  if (typeof getPhoneNumber !== 'function') {
    throw new BusinessError('PHONE_AUTH_UNAVAILABLE', '当前服务暂未开通微信手机号验证');
  }
  let result;
  try {
    // The one-time code is verified by WeChat and must never be logged or persisted.
    result = await getPhoneNumber.call(cloud.openapi.phonenumber, { code });
  } catch (_) {
    throw new BusinessError('PHONE_AUTH_INVALID', '微信手机号授权已过期，请重新授权');
  }
  const context = cloud.getWXContext();
  const info = result && (result.phoneInfo || result.phone_info);
  const watermark = result && result.watermark;
  const expectedAppId = context && context.APPID;
  const sourceAppId = watermark && watermark.appid;
  if (!info || typeof expectedAppId !== 'string' || !expectedAppId
    || (sourceAppId && sourceAppId !== expectedAppId)) {
    throw new BusinessError('PHONE_AUTH_INVALID', '微信手机号授权校验失败，请重试');
  }
  return { profile: await saveOwnedProfile(openid, phonePayload(result)) };
}

async function ownedDeactivation(openid) {
  const result = await db.collection('account_deactivation_requests')
    .where({ _openid: openid }).limit(1).get();
  return (result.data || [])[0] || null;
}

async function getDeactivation(openid) {
  return { deactivation: publicDeactivation(await ownedDeactivation(openid)) };
}

async function requestDeactivation(openid) {
  const existing = await ownedDeactivation(openid);
  if (existing) return { deactivation: publicDeactivation(existing) };

  const now = Date.now();
  const request = {
    _id: crypto.createHash('sha256').update(openid).digest('hex'),
    _openid: openid,
    status: 'PENDING',
    requestedAt: now,
    updatedAt: now
  };
  try {
    await db.collection('account_deactivation_requests').add({ data: request });
    return { deactivation: publicDeactivation(request) };
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    const raced = await ownedDeactivation(openid);
    if (!raced) throw error;
    return { deactivation: publicDeactivation(raced) };
  }
}

async function dispatch(event, openid) {
  const action = event && event.action;
  if (action === 'getProfile') return getProfile(openid);
  if (action === 'updateProfile') return updateProfile(event, openid);
  if (action === 'bindPhone') return bindPhone(event, openid);
  if (action === 'getDeactivation') return getDeactivation(openid);
  if (action === 'requestDeactivation') return requestDeactivation(openid);
  throw new BusinessError('FORBIDDEN_ACTION', '不支持的账号服务操作');
}

exports.main = async event => {
  try {
    const openid = cloud.getWXContext().OPENID;
    if (typeof openid !== 'string' || !openid) {
      throw new BusinessError('UNAUTHENTICATED', '无法获取当前用户身份');
    }
    return { success: true, data: await dispatch(event || {}, openid) };
  } catch (error) {
    return fail(error);
  }
};

exports._test = {
  dispatch,
  getDeactivation,
  getProfile,
  isDuplicateKey,
  bindPhone,
  phonePayload,
  requestDeactivation,
  updateProfile
};
