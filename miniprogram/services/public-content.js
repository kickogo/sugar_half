'use strict';
const { callCloud } = require('./cloud');

const MESSAGES = Object.freeze({
  UNAUTHORIZED: '无法识别当前用户', FORBIDDEN: '仅管理员可维护公示内容',
  INVALID_ARGUMENT: '提交内容无效，请检查后重试', STATE_CONFLICT: '内容状态已变化，请刷新后重试',
  NOT_FOUND: '内容不存在', SERVICE_ERROR: '公示服务暂时不可用', RESPONSE_INVALID: '公示服务返回异常'
});

function error(code, message) { const value = new Error(MESSAGES[code] || message || MESSAGES.SERVICE_ERROR); value.code = code; return value; }
function object(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function call(action, data = {}, client) {
  const runtime = client || wx;
  if (!runtime || !runtime.cloud) return Promise.reject(error('SERVICE_ERROR'));
  return callCloud(runtime, 'publicContentService', { action, ...data }).then(response => {
    const result = response && response.result;
    if (!result || result.success !== true) throw error(result && result.code || 'SERVICE_ERROR', result && result.errMsg);
    if (!object(result.data)) throw error('RESPONSE_INVALID');
    return result.data;
  }).catch(reason => { throw reason && reason.code ? reason : error('SERVICE_ERROR'); });
}

async function overview(options = {}) {
  const data = await call('getPublicOverview', {}, options.client);
  if (typeof data.customerServicePhone !== 'string' || typeof data.businessHours !== 'string') throw error('RESPONSE_INVALID');
  return data;
}
async function notice(options = {}) {
  const data = await call('getPublishedNotice', {}, options.client);
  if (data.notice !== null && (!object(data.notice) || !Array.isArray(data.notice.sections)
    || !data.notice.sections.every(section => object(section) && Array.isArray(section.paragraphs)
      && section.paragraphs.every(paragraph => typeof paragraph === 'string')))) throw error('RESPONSE_INVALID');
  return data;
}
async function licenses(options = {}) {
  const data = await call('getPublishedLicenses', {}, options.client);
  if (!Array.isArray(data.licenses) || !data.licenses.every(item => object(item)
    && typeof item.imageFileId === 'string' && item.imageFileId.startsWith('cloud://'))) throw error('RESPONSE_INVALID');
  return data;
}
async function admin(options = {}) {
  const data = await call('getAdminContent', {}, options.client);
  if (!Array.isArray(data.licenses) || !(data.noticeDraft === null || object(data.noticeDraft))
    || !(data.publishedNotice === null || object(data.publishedNotice))) throw error('RESPONSE_INVALID');
  return data;
}
function saveNotice(data, options = {}) { return call('saveNoticeDraft', data, options.client); }
function publishNotice(noticeId, options = {}) { return call('publishNotice', { noticeId }, options.client); }
function saveLicense(data, options = {}) { return call('saveLicenseDraft', data, options.client); }
function publishLicense(licenseId, options = {}) { return call('publishLicense', { licenseId }, options.client); }
function rejectLicense(licenseId, reviewRemark, options = {}) { return call('rejectLicense', { licenseId, reviewRemark }, options.client); }

module.exports = { MESSAGES, admin, licenses, notice, overview, publishLicense, publishNotice, rejectLicense, saveLicense, saveNotice };
