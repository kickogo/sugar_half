'use strict';

const { TIERS } = require('../../utils/tiers');

const tabs = [
  { key: 'members', label: '会员', title: '会员管理', empty: '暂无会员' },
  { key: 'stock', label: '积分商品', title: '兑换库存', empty: '暂无兑换商品' },
  { key: 'offers', label: '优惠券', title: '优惠券配置', empty: '暂无优惠券' },
  { key: 'gifts', label: '礼品卡', title: '发行记录', empty: '暂无礼品卡记录' }
];
const memberStates = { NONE: '普通用户', ACTIVE: '正常', SUSPENDED: '已暂停', EXPIRED: '已过期' };
const giftStates = { ACTIVE: '待绑定', BOUND: '已绑定', VOID: '已作废', EXPIRED: '已过期' };
const natural = value => Number.isSafeInteger(value) && value >= 0;
const yuan = cents => (cents / 100).toFixed(2);

function check(ok, message = '数据有变，请刷新后重试') {
  if (!ok) throw new Error(message);
}

function time(ms) {
  check(natural(ms));
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
}

function entry(row) {
  check(row && typeof row.id === 'string' && row.id && (natural(row.version) || (typeof row.version === 'string' && row.version)));
  return { id: row.id, version: row.version };
}

// 仅投影前端所需的字段，避免历史记录中的无关信息进入视图。
function member(row) {
  const base = entry(row);
  const { nickName, memberStatus, level, growth, scores, balanceCents } = row;
  check(typeof nickName === 'string' && Object.prototype.hasOwnProperty.call(memberStates, memberStatus) &&
    Number.isInteger(level) && TIERS[level - 1] && [growth, scores, balanceCents].every(natural));
  return {
    ...base, nickName: nickName || '微信用户', initial: Array.from(nickName)[0] || '甜',
    tier: TIERS[level - 1].name, growth, scores, balance: yuan(balanceCents),
    memberStatus, statusText: memberStates[memberStatus], active: ['NONE', 'ACTIVE'].includes(memberStatus)
  };
}

function detail(row) {
  const item = member(row);
  check(Array.isArray(row.logs));
  const logs = row.logs.map(({ title, scoresChange, createdAt }, i) => {
    check(typeof title === 'string' && Number.isSafeInteger(scoresChange));
    return { id: i, title, date: time(createdAt), change: (scoresChange > 0 ? '+' : '') + scoresChange };
  });
  return { ...item, logs };
}

function stock(row) {
  const base = entry(row);
  const { title, configured, stock, status, requiredScores, redeemCount } = row;
  check(typeof title === 'string' && typeof configured === 'boolean' && [0,1].includes(status)
    && [stock, requiredScores, redeemCount].every(natural));
  return {
    ...base, title, configured, stock, requiredScores, redeemCount, enabled: status === 1,
    statusText: !configured ? '待配置' : status === 0 ? '已下架' : !stock ? '已兑完' : '已上架'
  };
}

function offer(row) {
  const base = entry(row);
  const { title, faceCents, minSpendCents, days, enabled } = row;
  check(typeof title === 'string' && typeof enabled === 'boolean' && [faceCents, minSpendCents, days].every(natural));
  return {
    ...base, title, face: yuan(faceCents), threshold: yuan(minSpendCents), days, enabled,
    terms: minSpendCents ? '满 ' + yuan(minSpendCents) + ' 元可用' : '无使用门槛'
  };
}

function gift(row) {
  const base = entry(row);
  const { last4, amountCents, createdAt, expiresAt, status } = row;
  check(typeof last4 === 'string' && /^[A-Z0-9-]{4}$/.test(last4) && natural(amountCents)
    && Object.prototype.hasOwnProperty.call(giftStates, status));
  return {
    ...base, last4, amount: yuan(amountCents), issued: time(createdAt), expires: time(expiresAt),
    status, statusText: giftStates[status]
  };
}

function page(tab, data, rows, cursor) {
  const format = { members: member, stock, offers: offer, gifts: gift }[tab];
  check(data && Array.isArray(data.items));
  if (['members', 'gifts'].includes(tab)) check(typeof data.hasMore === 'boolean');
  if (data.hasMore) check(data.nextCursor && typeof data.nextCursor === 'string' && data.nextCursor !== cursor);
  const merged = new Map(rows.map(item => [item.id, item]));
  for (const item of data.items.map(format)) merged.set(item.id, item);
  return { rows: Array.from(merged.values()), cursor: data.hasMore ? data.nextCursor : '' };
}

function issued({ last4, cardNo, pin, amountCents, expiresAt, replayed }) {
  check(natural(amountCents) && amountCents > 0 && typeof last4 === 'string' && /^[A-Z0-9-]{4}$/.test(last4));
  const card = { amount: yuan(amountCents), expires: time(expiresAt), last4 };
  if (replayed === true) return card;
  check(typeof cardNo === 'string' && /^[A-Z0-9-]{6,32}$/.test(cardNo) && cardNo.endsWith(last4)
    && typeof pin === 'string' && /^[a-zA-Z0-9]{6,32}$/.test(pin));
  return { ...card, cardNo, pin };
}

function whole(input, min, max, message) {
  const value = Number(input);
  check(/^\d+$/.test(input) && natural(value) && value >= min && value <= max, message);
  return value;
}

function money(input, isThreshold = false) {
  const message = isThreshold ? '门槛请填 0 至 99999.99 元' : '面额请填 0.01 至 9999.99 元';
  check(/^\d+(\.\d{1,2})?$/.test(input), message);
  const [yuan, fen = ''] = input.split('.');
  return whole(yuan + fen.padEnd(2, '0'), isThreshold ? 0 : 1, isThreshold ? 9999999 : 999999, message);
}

function benefitCodeOf(value, scanned = false) {
  const code = typeof value === 'string' ? value.trim() : '';
  check(!/^\d{12}$/.test(code.replace(/\s/g, '')), '会员码仅用于核验身份，请出示「我的券」里的券码');
  if (scanned) {
    check(code === value && /^[\x20-\x7e]{1,64}$/.test(code) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(code),
      '未识别券码，请扫描「我的券」里的二维码');
  } else if (/^TS(?:[ \u3000]+[A-F0-9]{4}){6}$/.test(code)) {
    // 只去掉「我的券」新版手输格式的分组空格，扫码和其他历史券号均保留原值。
    return code.replace(/[ \u3000]/g, '');
  }
  check(code && code.length <= 64, '请填写权益码');
  return code;
}

function operation({ screen, current, form, superAdmin, legacy }) {
  const { enabled, subtract } = form;
  const reason = form.reason.trim();
  if (screen === 'redeem') {
    const benefitCode = benefitCodeOf(form.benefitCode, form.scanned);
    return { action: 'redeem', fields: { benefitCode }, content: '核销尾号 ' + benefitCode.slice(-4) + ' 的权益后不可再次使用。' };
  }
  check(reason.length >= (legacy ? 2 : 1) && reason.length <= (legacy ? 200 : 100), '请填写操作原因');
  const target = current ? { id: current.id, version: current.version, reason } : { reason };
  switch (screen) {
    case 'adjust': {
      const targetOpenid = form.targetOpenid.trim();
      check(legacy ? targetOpenid : current && current.active, '请确认会员身份和状态');
      const delta = (subtract ? -1 : 1) * whole(form.delta, 1, 1000000, '积分请填 1 至 1000000 的整数');
      check(legacy || current.scores + delta >= 0, '可用积分不足');
      const name = legacy ? '尾号 ' + targetOpenid.slice(-4) + ' 的用户' : current.nickName;
      return { action: legacy ? 'legacy' : 'adjust', fields: legacy ? { targetOpenid, delta, reason } : { ...target, delta },
        content: '为' + name + (subtract ? '扣减 ' : '增加 ') + Math.abs(delta) + ' 积分。' };
    }
    case 'status': {
      check(superAdmin && current && current.memberStatus !== 'EXPIRED', '当前无法修改该会员状态');
      const memberStatus = current.active ? 'SUSPENDED' : 'ACTIVE';
      return { action: 'status', fields: { ...target, memberStatus },
        content: (current.active ? '暂停' : '恢复') + current.nickName + '的会员权益。' };
    }
    case 'stock': {
      const stock = whole(form.stock, 0, Number.MAX_SAFE_INTEGER, '库存请填非负整数');
      return { action: 'saveStock', fields: { ...target, stock, status: enabled ? 1 : 0 },
        content: current.title + '的库存将调整为 ' + stock + ' 件，' + (enabled ? '上架' : '下架') + '。' };
    }
    case 'offer': {
      const title = form.title.trim();
      check(title && Array.from(title).length <= 24, '券名请填 1 至 24 字');
      const faceCents = money(form.face), minSpendCents = money(form.threshold, true);
      const days = whole(form.days, 1, 365, '有效期请填 1 至 365 天');
      return { action: 'saveOffer', fields: { ...target, title, faceCents, minSpendCents, days, enabled },
        content: title + '将' + (enabled ? '开放' : '停止') + '领取。面额 ' + yuan(faceCents) + ' 元，满 ' + yuan(minSpendCents) + ' 元可用，领取后 ' + days + ' 天有效。' };
    }
    case 'issue': {
      check(superAdmin, '没有发卡权限');
      const amountCents = money(form.amount), days = whole(form.days, 1, 1095, '有效期请填 1 至 1095 天');
      return { action: 'issueGift', fields: { amountCents, days, reason },
        content: '将发行 1 张 ' + yuan(amountCents) + ' 元礼品卡，' + days + ' 天内可绑定。卡密仅显示一次。' };
    }
    case 'void':
      check(superAdmin && current && current.status === 'ACTIVE', '当前无法作废');
      return { action: 'voidGift', fields: target, content: '尾号 ' + current.last4 + ' 的 ' + current.amount + ' 元礼品卡作废后将无法绑定。' };
    default:
      throw new Error('请确认操作');
  }
}

module.exports = { tabs, page, detail, issued, operation, benefitCodeOf };
