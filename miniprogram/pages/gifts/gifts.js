'use strict';

const { showScores } = require('../scores/navigation');
const club = require('../../services/club');
const { membership } = require('../../utils/tiers');
const { initialShopContact, shopContactMethods } = require('../../utils/shop-contact');

const EMPTY_FORM = { cardNo: '', pin: '', promo: '', agreed: false };
const CARD_NO = /^[A-Z0-9-]{6,32}$/;
const MESSAGES = {
  OFFER_UNAVAILABLE: '活动已暂停，请查看其他优惠',
  ALREADY_CLAIMED: '已领取，请到我的券查看',
  PROMO_UNAVAILABLE: '优惠码无效或已兑完',
  GIFT_UNAVAILABLE: '请核对卡号和密码，或联系门店',
  TOO_MANY_ATTEMPTS: '尝试次数过多，请 10 分钟后重试',
  MEMBER_INACTIVE: '会员权益已暂停，请联系门店',
  INVALID_ARGUMENT: '请检查输入内容',
  CLUB_DISABLED: '会员服务暂未开放',
  CLUB_NOT_CONFIGURED: '活动暂未开放，请联系门店'
};

function notify(title) {
  wx.showToast({ title, icon: 'none' });
}

function giftRecord(row, id) {
  const time = new Date(row.createdAt + 8 * 3600000);
  if (!Number.isSafeInteger(row.createdAt) || !Number.isSafeInteger(row.amountCents) || row.amountCents <= 0) {
    throw new Error('礼品卡记录异常');
  }
  return {
    id, title: row.title || '礼品卡', amount: (row.amountCents / 100).toFixed(2),
    date: time.toISOString().slice(0, 16).replace('T', ' ')
  };
}

function offerList(offers) {
  return {
    offers,
    hasBundle: offers.some(row => row.id !== 'welfare59'),
    canClaimAll: offers.some(row => row.id !== 'welfare59' && !row.claimed)
  };
}

const VIEWS = {
  cards: {
    title: '我的礼品卡', subtitle: 'ToSweet Gift Card', heading: '礼品卡余额查询暂未开放',
    detail: '如需核对卡内余额或使用范围，请联系门店。'
  },
  redeem: {
    title: '兑换礼品卡', subtitle: 'ToSweet Gift Card', heading: '在线绑卡暂未开放',
    detail: '持有实体礼品卡可向门店咨询使用方式。请保管好卡片，勿在聊天中发送卡号或密码。'
  },
  promo: {
    title: '兑换优惠码', subtitle: 'ToSweet Club', heading: '优惠码兑换暂未开放',
    detail: '已兑换的券可在「我的券」中查看有效期和使用条件。'
  },
  welcome: {
    title: '领券中心', subtitle: 'ToSweet Club', heading: '新人领券暂未开放',
    detail: '可前往积分商城查看可兑换的礼券，或向门店咨询当前活动。'
  }
};

Page({
  data: { ...initialShopContact },
  data: {
    view: 'cards', info: VIEWS.cards, loading: true, error: false, busy: false,
    member: null, gifts: [], ...offerList([]), ...EMPTY_FORM
  },

  onLoad(options = {}) {
    const view = Object.keys(VIEWS).includes(options.view) ? options.view : 'cards';
    this._fromScores = view === 'promo' && options.from === 'scores';
    this.selectView(view);
  },

  selectView(view) {
    this.setData({ view, info: VIEWS[view], ...EMPTY_FORM });
    wx.setNavigationBarTitle({ title: VIEWS[view].title });
  },

  onShow() {
    this._visit = {};
    return this.reload();
  },

  onHide() {
    this._visit = null;
    this.setData({ ...EMPTY_FORM, busy: false });
    this.closeShopContact();
  },

  onUnload() { this.onHide(); },

  async reload() {
    const visit = this._visit;
    if (!visit || visit.loading) return;
    visit.loading = true;
    this.setData({ loading: true, error: false, member: null, gifts: [], ...offerList([]), ...EMPTY_FORM });
    try {
      const data = await club.summary();
      if (this._visit !== visit) return;
      const member = membership(data);
      const gifts = member ? data.gifts.map(giftRecord) : [];
      const offers = member ? data.offers.map(({ id, title, desc, claimed, days, faceValue }) => ({
        id, title, desc, claimed, days:days || 30, faceValue:faceValue || 0
      })) : [];
      this.setData({ member, gifts, ...offerList(offers), loading: false });
    } catch (_) {
      if (this._visit === visit) this.setData({ loading: false, error: true });
    } finally {
      visit.loading = false;
    }
  },

  canSubmit(view) {
    const { member, busy } = this.data;
    return this._visit && !busy && member && !member.inactive && view === this.data.view;
  },

  onInput(event) {
    const field = event.currentTarget.dataset.field;
    const view = field === 'promo' ? 'promo' : 'redeem';
    if (!this.canSubmit(view) || !['promo', 'pin', 'cardNo'].includes(field)) return;
    this.setData({ [field]: event.detail.value });
  },

  onScan() {
    if (!this.canSubmit('redeem')) return;
    if (!wx.scanCode) return notify('请在微信中扫码，或手动输入卡号');
    const visit = this._visit;
    wx.scanCode({
      onlyFromCamera: true,
      success: ({ result }) => {
        if (!this.canSubmit('redeem') || this._visit !== visit) return;
        const cardNo = typeof result === 'string' && result.trim().toUpperCase();
        if (!cardNo || !CARD_NO.test(cardNo)) return notify('未识别到卡号，请手动输入');
        this.setData({ cardNo, pin: '' });
      }
    });
  },

  onAgree() {
    if (this.canSubmit('redeem')) this.setData({ agreed: !this.data.agreed });
  },

  onBindCard() {
    if (!this.canSubmit('redeem')) return;
    const cardNo = this.data.cardNo.trim().toUpperCase();
    if (!CARD_NO.test(cardNo)) return notify('请输入 6 至 32 位卡号');
    if (!/^[a-zA-Z0-9]{6,32}$/.test(this.data.pin)) return notify('请输入 6 至 32 位字母或数字密码');
    if (!this.data.agreed) return notify('请先阅读并同意礼品卡使用规则');
    const visit = this._visit;
    this.setData({ busy: true });
    const cancel = () => {
      if (this._visit === visit) this.setData({ busy: false });
    };
    wx.showModal({
      title: '确认兑换礼品卡？',
      content: '卡内金额将一次性转入当前会员余额，兑换后不可再次绑定。',
      confirmText: '确认兑换',
      success: ({ confirm }) => {
        if (this._visit !== visit || !confirm) return cancel();
        const pin = this.data.pin;
        this.setData({ pin: '' });
        return this.submit(() => club.bindGift(cardNo, pin));
      },
      fail: cancel
    });
  },

  onClaim(event) {
    const id = event.currentTarget.dataset.id;
    if (!this.canSubmit('welcome')) return;
    const { offers, canClaimAll } = this.data;
    if (id === 'all' ? !canClaimAll : !offers.some(row => row.id === id && !row.claimed)) return;
    return this.submit(() => club.claim(id));
  },

  onPromo() {
    if (!this.canSubmit('promo')) return;
    const code = this.data.promo.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{4,32}$/.test(code)) return notify('请输入 4 至 32 位优惠码');
    return this.submit(() => club.promo(code));
  },

  async submit(operation) {
    const visit = this._visit;
    this.setData({ busy: true });
    try {
      const result = await operation();
      if (this._visit !== visit) return;
      if (this.data.view === 'redeem') {
        if (!Number.isSafeInteger(result.amountCents) || result.amountCents <= 0) throw new Error('兑换结果异常');
        this.selectView('cards');
        notify('已到账 ¥' + (result.amountCents / 100).toFixed(2));
        await this.reload();
      } else {
        if (!Array.isArray(result.offerIds) || !result.offerIds.length || result.claimed !== result.offerIds.length) {
          throw new Error('领券结果异常');
        }
        const offers = this.data.offers.map(row => result.offerIds.includes(row.id) ? { ...row, claimed: true } : row);
        this.setData({ ...offerList(offers), promo: '' });
        notify('已领取 ' + result.claimed + ' 张优惠券');
      }
    } catch (error) {
      if (this._visit !== visit) return;
      const code = error && error.code;
      const known = Object.prototype.hasOwnProperty.call(MESSAGES, code);
      notify(known ? MESSAGES[code] : '操作结果未确认，请先查看账户记录');
      if (!known || ['ALREADY_CLAIMED', 'OFFER_UNAVAILABLE', 'MEMBER_INACTIVE', 'CLUB_DISABLED'].includes(code)) await this.reload();
    } finally {
      if (this._visit === visit) this.setData({ busy: false });
    }
  },

  onOpen(e) {
    if (this.data.busy) return;
    const view = e.currentTarget.dataset.view;
    if (view === 'cards' || view === 'redeem') {
      this.selectView(view);
      return;
    }
    if (view === 'store' || view === 'benefits') {
      showScores(this, view);
    }
  },

  onShop() { wx.switchTab({ url: '/pages/goods/goods' }); },
  ...shopContactMethods
});
