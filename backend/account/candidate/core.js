'use strict';

const DEFAULT_PROFILE = Object.freeze({
  nickName: '微信用户',
  avatarUrl: '',
  gender: '',
  birthday: '',
  birthdayCalendar: 'solar',
  region: '',
  recommendations: false,
  memberStatus: 'NONE',
  scores: 0
});

const MEMBER_STATUSES = new Set(['NONE', 'ACTIVE', 'SUSPENDED', 'EXPIRED']);
const UPDATE_FIELDS = new Set([
  'action', 'nickName', 'avatarUrl', 'gender', 'birthday', 'birthdayCalendar', 'region', 'recommendations'
]);

class BusinessError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BusinessError';
    this.code = code;
  }
}

function normalizeNickName(value) {
  if (typeof value !== 'string') {
    throw new BusinessError('INVALID_ARGUMENT', '昵称格式无效');
  }
  const cleaned = value.trim();
  const length = Array.from(cleaned).length;
  if (length < 1 || length > 24 || /[\u0000-\u001f\u007f-\u009f]/.test(cleaned)) {
    throw new BusinessError('INVALID_ARGUMENT', '昵称需为 1 至 24 个字符且不能包含控制字符');
  }
  return cleaned;
}

function normalizeAvatarUrl(value) {
  if (typeof value !== 'string') {
    throw new BusinessError('INVALID_ARGUMENT', '头像地址格式无效');
  }
  const cleaned = value.trim();
  if (cleaned === '') return '';
  if (cleaned.length > 1024 || !/^cloud:\/\/[^/\s]+\/[^\s]+$/.test(cleaned)
    || /[\u0000-\u001f\u007f-\u009f]/.test(cleaned)) {
    throw new BusinessError('INVALID_ARGUMENT', '头像必须是当前云环境中的云文件');
  }
  return cleaned;
}

function normalizeGender(value) {
  if (!['', 'male', 'female'].includes(value)) {
    throw new BusinessError('INVALID_ARGUMENT', '性别选项无效');
  }
  return value;
}

function normalizeBirthday(value, calendar) {
  if (typeof value !== 'string' || !['solar', 'lunar'].includes(calendar)) {
    throw new BusinessError('INVALID_ARGUMENT', '生日或历法格式无效');
  }
  const cleaned = value.trim();
  if (!cleaned) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (!match) throw new BusinessError('INVALID_ARGUMENT', '生日需使用 YYYY-MM-DD 格式');
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) {
    throw new BusinessError('INVALID_ARGUMENT', '生日日期无效');
  }
  if (calendar === 'lunar') {
    if (day > 30) throw new BusinessError('INVALID_ARGUMENT', '农历日期无效');
  } else {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      throw new BusinessError('INVALID_ARGUMENT', '公历日期无效');
    }
  }
  return cleaned;
}

function normalizeRegion(value) {
  if (typeof value !== 'string') throw new BusinessError('INVALID_ARGUMENT', '地区格式无效');
  const cleaned = value.trim();
  if (Array.from(cleaned).length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(cleaned)) {
    throw new BusinessError('INVALID_ARGUMENT', '地区需少于 80 个字符');
  }
  return cleaned;
}

function maskPhone(value, countryCode = '') {
  const phone = typeof value === 'string' && /^\d{3,15}$/.test(value) ? value : '';
  if (!/^\d{3,15}$/.test(phone)) return '';
  const country = typeof countryCode === 'string' && /^\d{1,5}$/.test(countryCode) ? countryCode : '';
  return (country ? '+' + country + ' ' : '') + phone.slice(0, Math.min(3, phone.length - 4)) + '****' + phone.slice(-4);
}

function phoneBindingCode(value) {
  if (typeof value !== 'string') throw new BusinessError('INVALID_ARGUMENT', '请通过微信授权手机号');
  const code = value.trim();
  if (code.length < 1 || code.length > 512 || /[\u0000-\u0020\u007f-\u009f]/.test(code)) {
    throw new BusinessError('INVALID_ARGUMENT', '微信手机号授权已过期，请重新授权');
  }
  return code;
}

function normalizeProfileUpdate(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new BusinessError('INVALID_ARGUMENT', '个人资料无效');
  }
  const unexpected = Object.keys(event).find(key => !UPDATE_FIELDS.has(key));
  if (unexpected) {
    throw new BusinessError('FORBIDDEN_FIELD', '个人资料包含不可修改字段');
  }
  const update = {};
  if (Object.prototype.hasOwnProperty.call(event, 'nickName')) update.nickName = normalizeNickName(event.nickName);
  if (Object.prototype.hasOwnProperty.call(event, 'avatarUrl')) update.avatarUrl = normalizeAvatarUrl(event.avatarUrl);
  if (Object.prototype.hasOwnProperty.call(event, 'gender')) update.gender = normalizeGender(event.gender);
  const hasBirthday = Object.prototype.hasOwnProperty.call(event, 'birthday');
  const hasCalendar = Object.prototype.hasOwnProperty.call(event, 'birthdayCalendar');
  if (hasBirthday || hasCalendar) {
    const calendar = hasCalendar ? event.birthdayCalendar : 'solar';
    if (!['solar', 'lunar'].includes(calendar)) throw new BusinessError('INVALID_ARGUMENT', '生日历法无效');
    update.birthdayCalendar = calendar;
    update.birthday = normalizeBirthday(hasBirthday ? event.birthday : '', update.birthdayCalendar);
  }
  if (Object.prototype.hasOwnProperty.call(event, 'region')) update.region = normalizeRegion(event.region);
  if (Object.prototype.hasOwnProperty.call(event, 'recommendations')) {
    if (typeof event.recommendations !== 'boolean') throw new BusinessError('INVALID_ARGUMENT', '个性化推荐选项无效');
    update.recommendations = event.recommendations;
  }
  if (!Object.keys(update).length) throw new BusinessError('INVALID_ARGUMENT', '请提供要修改的个人资料');
  return update;
}

function publicProfile(document) {
  const source = document && typeof document === 'object' ? document : {};
  return {
    nickName: typeof source.nickName === 'string' && source.nickName.trim()
      ? source.nickName.trim()
      : DEFAULT_PROFILE.nickName,
    avatarUrl: typeof source.avatarUrl === 'string' ? source.avatarUrl : DEFAULT_PROFILE.avatarUrl,
    gender: typeof source.gender === 'string' && ['male', 'female'].includes(source.gender) ? source.gender : '',
    birthday: typeof source.birthday === 'string' ? source.birthday : '',
    birthdayCalendar: source.birthdayCalendar === 'lunar' ? 'lunar' : 'solar',
    region: typeof source.region === 'string' ? source.region : '',
    recommendations: typeof source.recommendations === 'boolean' ? source.recommendations : false,
    phoneMasked: maskPhone(source.phoneNumber, source.phoneCountryCode),
    memberStatus: MEMBER_STATUSES.has(source.memberStatus)
      ? source.memberStatus
      : (source.isVIP === true ? 'ACTIVE' : DEFAULT_PROFILE.memberStatus),
    scores: Number.isSafeInteger(source.scores) && source.scores >= 0 ? source.scores : DEFAULT_PROFILE.scores
  };
}

function publicDeactivation(document) {
  if (!document) return null;
  return {
    status: document.status,
    requestedAt: document.requestedAt,
    updatedAt: document.updatedAt
  };
}

module.exports = {
  BusinessError,
  DEFAULT_PROFILE,
  normalizeAvatarUrl,
  maskPhone,
  normalizeBirthday,
  normalizeGender,
  normalizeNickName,
  normalizeProfileUpdate,
  normalizeRegion,
  publicDeactivation,
  phoneBindingCode,
  publicProfile
};
