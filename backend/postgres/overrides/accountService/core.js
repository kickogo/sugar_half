'use strict';

const DEFAULT_PROFILE = Object.freeze({
  nickName: '微信用户',
  avatarUrl: '',
  memberStatus: 'NONE',
  scores: 0
});

const MEMBER_STATUSES = new Set(['NONE', 'ACTIVE', 'SUSPENDED', 'EXPIRED']);
const UPDATE_FIELDS = new Set(['action', 'nickName', 'avatarUrl']);
const PLATFORM_EVENT_METADATA_FIELDS = new Set(['userInfo']);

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

function normalizeProfileUpdate(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new BusinessError('INVALID_ARGUMENT', '个人资料无效');
  }
  const unexpected = Object.keys(event).find(key => (
    !UPDATE_FIELDS.has(key) && !PLATFORM_EVENT_METADATA_FIELDS.has(key)
  ));
  if (unexpected) {
    throw new BusinessError('FORBIDDEN_FIELD', '个人资料包含不可修改字段');
  }
  const update = {};
  if (Object.prototype.hasOwnProperty.call(event, 'nickName')) update.nickName = normalizeNickName(event.nickName);
  if (Object.prototype.hasOwnProperty.call(event, 'avatarUrl')) update.avatarUrl = normalizeAvatarUrl(event.avatarUrl);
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
  normalizeNickName,
  normalizeProfileUpdate,
  publicDeactivation,
  publicProfile
};
