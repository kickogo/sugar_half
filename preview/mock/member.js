'use strict';

const { nextBenefitCode } = require('./benefit-code');

const STORE = {
  version: 1, name: '木渎花样城店', address: '苏州市吴中区木渎镇花样城',
  phone: '0000-00000000', businessHours: { open: '09:00', close: '21:00' },
  pickupEnabled: true, deliveryEnabled: true
};

// Simulate the cloud serialization boundary so page edits never mutate the source.
function ok(data) {
  return { success: true, data: JSON.parse(JSON.stringify(data)) };
}

function fail(code = 'FORBIDDEN_ACTION', errMsg = '本地预览不支持该操作') {
  return { success: false, code, errMsg };
}

function createAddressBook(now) {
  const region = { province: '江苏省', city: '苏州市', district: '吴中区', street: '木渎镇' };
  const addresses = [];
  let nextId = 1;

  function handle({ action, addressId, expectedVersion, address = {}, isDefault }) {
    if (action === 'list') return ok({ addresses });
    if (!['create', 'get', 'setDefault', 'remove', 'update'].includes(action)) return fail();

    const creating = action === 'create';
    const current = creating ? null : addresses.find(item => item._id === addressId);
    if (!creating && !current) return fail('ADDRESS_NOT_FOUND', '地址不存在或已删除');
    if (action === 'get') return ok({ address: current });
    if (current && current.version !== expectedVersion) return fail('VERSION_CONFLICT', '地址已更新，请刷新');
    if (creating && addresses.length >= 10) return fail('ADDRESS_LIMIT_EXCEEDED', '最多保存 10 个收货地址');

    const time = now();
    if (action === 'remove') {
      addresses.splice(addresses.indexOf(current), 1);
      const replacement = current.isDefault && addresses.length ? addresses[0] : null;
      if (replacement) {
        replacement.isDefault = true;
        replacement.version++;
        replacement.updatedAt = time;
      }
      return ok({ removedId: addressId, defaultAddress: replacement });
    }

    const fields = {};
    if (creating || action === 'update') {
      const limits = { name: 40, phone: 20, province: 30, city: 30, district: 30, street: 60, detail: 120 };
      for (const [key, limit] of Object.entries(limits)) {
        const text = address && typeof address[key] === 'string' ? address[key].trim() : '';
        if ((!text && key !== 'street') || text.length > limit || (key === 'detail' && text.length < 2)) {
          return fail('INVALID_ARGUMENT', '请检查收货地址');
        }
        fields[key] = text;
      }
      if (!/^1[3-9]\d{9}$/.test(fields.phone)) return fail('INVALID_PHONE', '请输入有效的手机号');
    }

    const id = current ? current._id : 'preview-address-' + nextId++;
    const saved = {
      ...current, ...fields, _id: id, addressId: id, version: current ? current.version + 1 : 1,
      createdAt: current ? current.createdAt : time, updatedAt: time,
      isDefault: !addresses.length || action === 'setDefault' || isDefault === true || Boolean(current && current.isDefault)
    };
    if (current) addresses.splice(addresses.indexOf(current), 1);
    // Keep the default first, then the most recently changed addresses.
    if (saved.isDefault && addresses.length && addresses[0].isDefault) {
      addresses[0].isDefault = false;
      addresses[0].version++;
      addresses[0].updatedAt = time;
    }
    addresses.splice(saved.isDefault ? 0 : 1, 0, saved);
    return ok({ address: saved });
  }

  handle({ action: 'create', address: { ...region, name: '小甜', phone: '13800000000', detail: '示例花园 1 幢 101 室' } });
  handle({ action: 'create', address: { ...region, name: '小满', phone: '13900000000', detail: '示例大厦前台' } });
  return handle;
}

function list(rows, { cursor, pageSize = 20 }) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) return fail('INVALID_QUERY', '分页数量无效');
  const start = cursor ? rows.findIndex(row => row._id === cursor) + 1 : 0;
  if (cursor && !start) return fail('INVALID_CURSOR', '分页标识无效');
  const items = rows.slice(start, start + pageSize);
  const hasMore = start + items.length < rows.length;
  return ok({ items, hasMore, nextCursor: hasMore ? items[items.length - 1]._id : null });
}

function createBenefits(scores, profile, now, club) {
  const store = club ? scores : scores.map(row => ({...row}));
  const benefits = club ? club.benefits : [];
  const redemptions = new Map();

  return function handle(data) {
    const { action, requestId, scoreItemId } = data;
    if (club && action && action.startsWith('club.')) return club.handle(data,list);
    if (action === 'listStore') return list(store.filter(item => item.status === 1), data);
    if (action === 'listBenefits') {
      const time = now();
      return list(benefits.map(item => item.expiresAt <= time ? { ...item, status: 'EXPIRED' } : item), data);
    }
    if (action !== 'redeem') return fail();
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(requestId)) {
      return fail('INVALID_ARGUMENT', '兑换请求编号无效');
    }
    if (redemptions.has(requestId)) return ok(redemptions.get(requestId));
    const item = store.find(row => row._id === scoreItemId);
    if (profile.memberStatus === 'SUSPENDED') return fail('MEMBER_INACTIVE','会员已暂停');
    if (!item || item.status !== 1) return fail('ITEM_UNAVAILABLE', '权益商品不可兑换');
    if (item.stock <= 0) return fail('OUT_OF_STOCK', '库存不足');
    if (profile.scores < item.requiredScores) return fail('INSUFFICIENT_SCORES', '积分不足');

    const time = now();
    const benefitCode = nextBenefitCode();
    const expiresAt = item.expireTime > time ? item.expireTime : time + 30 * 86400000;
    benefits.unshift({
      ...(club ? {clubVersion:1,source:'redeem'} : {}),
      _id: benefitCode, benefitCode, scoreItemId, itemSnapshot: { ...item },
      status: 'ACTIVE', expiresAt, createdAt: time
    });
    item.stock--;
    item.redeemCount = (item.redeemCount || 0) + 1;
    if (club) club.record('redeem', item.title, -item.requiredScores);
    else profile.scores -= item.requiredScores;
    const result = { benefitCode, title: item.title, remainingScores: profile.scores, status: 'ACTIVE', expiresAt };
    redemptions.set(requestId, result);
    return ok(result);
  };
}

function createAccount(profile, now) {
  let deactivation = null;
  let phoneAuthorizationUsed = false;
  Object.assign(profile, {
    gender: '', birthday: '', birthdayCalendar: 'solar', region: '',
    recommendations: false, phoneMasked: ''
  });
  return function handle(data) {
    if (data.action === 'getProfile') return ok({ profile });
    if (data.action === 'bindPhone') {
      if (Object.keys(data).some(key => !['action', 'code'].includes(key))) {
        return fail('FORBIDDEN_FIELD', '手机号只能通过微信授权绑定');
      }
      if (data.code !== 'preview-phone-authorization' || phoneAuthorizationUsed) {
        return fail('PHONE_AUTH_INVALID', '预览手机号授权码无效或已使用');
      }
      phoneAuthorizationUsed = true;
      // Deliberately return only a synthetic masked placeholder, never a phone number.
      profile.phoneMasked = '138****0000';
      return ok({ profile });
    }
    if (data.action === 'updateProfile') {
      const editable = ['action', 'nickName', 'avatarUrl', 'gender', 'birthday', 'birthdayCalendar', 'region', 'recommendations'];
      if (Object.keys(data).some(key => !editable.includes(key))) {
        return fail('FORBIDDEN_FIELD', '只能修改个人资料字段');
      }
      const { nickName = profile.nickName, avatarUrl = profile.avatarUrl } = data;
      if (typeof nickName !== 'string' || !nickName.trim() || Array.from(nickName.trim()).length > 24
        || /[\u0000-\u001f\u007f-\u009f]/.test(nickName)
        || typeof avatarUrl !== 'string' || avatarUrl.length > 1024 || (avatarUrl && !/^cloud:\/\/[^/\s]+\/\S+$/.test(avatarUrl))) {
        return fail('INVALID_ARGUMENT', '请检查个人资料');
      }
      profile.nickName = nickName.trim();
      profile.avatarUrl = avatarUrl;
      if (Object.prototype.hasOwnProperty.call(data, 'gender')) {
        if (!['', 'male', 'female'].includes(data.gender)) return fail('INVALID_ARGUMENT', '性别选项无效');
        profile.gender = data.gender;
      }
      if (Object.prototype.hasOwnProperty.call(data, 'birthday') || Object.prototype.hasOwnProperty.call(data, 'birthdayCalendar')) {
        const birthday = Object.prototype.hasOwnProperty.call(data, 'birthday') ? data.birthday : '';
        const birthdayCalendar = data.birthdayCalendar || 'solar';
        const match = typeof birthday === 'string' && !birthday
          ? true : typeof birthday === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.test(birthday);
        if (!match || !['solar', 'lunar'].includes(birthdayCalendar)) return fail('INVALID_ARGUMENT', '生日格式无效');
        if (birthday && birthdayCalendar === 'lunar' && Number(birthday.slice(-2)) > 30) return fail('INVALID_ARGUMENT', '农历日期无效');
        if (birthday && birthdayCalendar === 'solar') {
          const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday);
          const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
          if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(m) - 1 || date.getUTCDate() !== Number(d)) {
            return fail('INVALID_ARGUMENT', '公历日期无效');
          }
        }
        profile.birthday = birthday;
        profile.birthdayCalendar = birthdayCalendar;
      }
      if (Object.prototype.hasOwnProperty.call(data, 'region')) {
        if (typeof data.region !== 'string' || Array.from(data.region.trim()).length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(data.region)) {
          return fail('INVALID_ARGUMENT', '地区格式无效');
        }
        profile.region = data.region.trim();
      }
      if (Object.prototype.hasOwnProperty.call(data, 'recommendations')) {
        if (typeof data.recommendations !== 'boolean') return fail('INVALID_ARGUMENT', '个性化推荐选项无效');
        profile.recommendations = data.recommendations;
      }
      return ok({ profile });
    }
    if (data.action === 'requestDeactivation' && !deactivation) {
      const time = now();
      deactivation = { status: 'PENDING', requestedAt: time, updatedAt: time };
    }
    if (['getDeactivation', 'requestDeactivation'].includes(data.action)) return ok({ deactivation });
    return fail();
  };
}

function publicContent(action, publishedAt) {
  if (action === 'getPublicOverview') {
    return ok({ customerServicePhone: STORE.phone, businessHours: STORE.businessHours.open + '–' + STORE.businessHours.close });
  }
  if (action === 'getPublishedNotice') {
    return ok({ notice: {
      noticeId: 'preview-notice', title: '下单须知', version: '预览版', publishedAt,
      sections: [
        { title: '预约与取货', paragraphs: ['请核对蛋糕尺寸、口味和预约时间。自提时请向店员出示取货码。'] },
        { title: '配送与保存', paragraphs: ['选择配送时，请确认地址和联系电话。收到蛋糕后请及时冷藏。'] }
      ]
    } });
  }
  if (action === 'getPublishedLicenses') {
    return ok({ licenses: [{
      licenseId: 'preview-license', licenseName: '营业执照（示例）', subjectName: STORE.name + ' · 仅供预览',
      imageFileId: 'cloud://preview/license', publishedAt
    }] });
  }
  return fail();
}

function createMember({ scores = [], now = Date.now, club, profile = { nickName: '小甜', avatarUrl: '', memberStatus: 'ACTIVE', scores: 1680 } } = {}) {
  const publishedAt = now();
  const addresses = createAddressBook(now);
  const account = createAccount(profile, now);
  const benefits = createBenefits(scores, profile, now, club);

  return function member(name, data = {}) {
    switch (name) {
      case 'accountService': return account(data);
      case 'getUserInfo': return ok({ scores: profile.scores });
      case 'benefitService': return benefits(data);
      case 'addressService': return addresses(data);
      case 'storeConfigService': return data.action === 'getPublic' ? ok({ config: STORE }) : fail();
      case 'publicContentService': return publicContent(data.action, publishedAt);
      default: return fail();
    }
  };
}

module.exports = { createMember, previewStore: () => JSON.parse(JSON.stringify(STORE)) };
