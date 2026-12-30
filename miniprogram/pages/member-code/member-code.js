'use strict';

const account = require('../../services/account');
const club = require('../../services/club');
const { membership, isInactive } = require('../../utils/tiers');
const { codeImage } = require('../../utils/club-qr');
const { published } = require('../../utils/decoration');
const { availableCoupons } = require('../my/benefit-summary');
const BRAND_MARK = '/image/brand/mark.png';
const EMPTY_PASS = { qr: '', token: '', tokenText: '', seconds: 0, codeError: false, codeLoading: false };

Page({
  data: {
    loading: true, error: false, initial: '', nickName: '', avatar: '', scores: null,
    ...EMPTY_PASS, member: null, inactive: false,
    qrLogo: BRAND_MARK,
    available: '—', coupons: [], couponLoading: false, couponError: false, incomplete: false
  },

  onShow() {
    this._active = true;
    const { logo } = published(wx);
    // 内置横版字标在小尺寸下不可读，取同套品牌的蛋糕图案。
    const qrLogo = ['/image/brand/logo.png', '/image/brand/logo-light.png'].includes(logo) ? BRAND_MARK : logo;
    this.setData({ qrLogo });
    return Promise.all([this.onRetry(), this.onRefreshCoupons()]);
  },

  onHide() {
    this._active = false;
    this._profileRequest = null;
    this._couponRequest = null;
    this.clearPass();
    this.setData(EMPTY_PASS);
  },

  onUnload() { this.onHide(); },

  async onRetry() {
    if (!this._active || this._profileRequest) return;
    const request = this._profileRequest = {};
    this.clearPass();
    this.setData({ ...EMPTY_PASS, loading: true, error: false, initial: '', nickName: '', avatar: '', scores: null, member: null });
    try {
      const [profile, summary] = await Promise.all([account.getProfile(), club.summary()]);
      if (this._profileRequest !== request) return;
      const member = membership(summary);
      const inactive = isInactive(profile.memberStatus) || isInactive(summary.memberStatus);
      const nickName = profile.nickName || '微信用户';
      this.setData({
        loading: false, nickName, initial: Array.from(nickName)[0], member, inactive,
        avatar: profile.avatarUrl, scores: member ? member.scores : profile.scores
      });
      if (member && !inactive) await this.onRefreshCode();
    } catch (_) {
      if (this._profileRequest === request) this.setData({ loading: false, error: true });
    } finally {
      if (this._profileRequest === request) this._profileRequest = null;
    }
  },

  clearPass() {
    this._codeRequest = null;
    clearTimeout(this._timer);
    this._timer = null;
  },

  async onRefreshCode() {
    if (!this._active || !this.data.member || this.data.inactive || this._codeRequest) return;
    this.clearPass();
    const request = this._codeRequest = {};
    this.setData({ ...EMPTY_PASS, codeLoading: true });
    try {
      const { token, expiresAt } = await club.code();
      if (this._codeRequest !== request) return;
      const remaining = expiresAt - Date.now();
      if (typeof token !== 'string' || !/^\d{12}$/.test(token) || !Number.isSafeInteger(expiresAt)
        || remaining <= 0 || remaining > 30000) throw new Error('会员码无效');
      const qr = codeImage(token);
      if (!qr || expiresAt <= Date.now()) throw new Error('会员码生成失败');
      // 扫码使用原始字符串，展示时每四位一组，保留前导零。
      this.setData({ token, tokenText: token.match(/\d{4}/g).join(' '), qr, codeLoading: false });
      this.updateCountdown(expiresAt);
    } catch (error) {
      if (this._codeRequest === request) {
        this.setData({ ...EMPTY_PASS, codeError: true, inactive: !!error && error.code === 'MEMBER_INACTIVE' });
      }
    } finally {
      if (this._codeRequest === request) this._codeRequest = null;
    }
  },

  updateCountdown(expiresAt) {
    const remaining = expiresAt - Date.now();
    if (remaining <= 0 || remaining > 30000) {
      // 极短剩余时间可能在生成二维码和渲染之间耗尽，此时请求锁还没有释放。
      if (this._codeRequest) this.setData({ ...EMPTY_PASS, codeError: true });
      else this.onRefreshCode();
      return;
    }
    const seconds = Math.ceil(remaining / 1000);
    this.setData({ seconds });
    const timer = this._timer = setTimeout(() => {
      if (this._active && this._timer === timer) this.updateCountdown(expiresAt);
    }, remaining - (seconds - 1) * 1000);
  },

  async onRefreshCoupons() {
    if (!this._active || this._couponRequest) return;
    const request = this._couponRequest = {};
    const active = () => this._couponRequest === request;
    this.setData({ couponLoading: true, couponError: false, coupons: [], available: '—', incomplete: false });
    try {
      const result = await availableCoupons(active);
      if (active() && result) this.setData({ ...result, coupons: result.coupons.slice(0, 5) });
    } catch (_) {
      if (active()) this.setData({ couponError: true });
    } finally {
      if (active()) {
        this._couponRequest = null;
        this.setData({ couponLoading: false });
      }
    }
  },

  onAvatarError(event) {
    if (this._active && this.data.avatar === event.currentTarget.dataset.url) this.setData({ avatar: '' });
  },

  onLogoError() {
    if (!this._active || !this.data.qrLogo) return;
    this.setData({ qrLogo: this.data.qrLogo === BRAND_MARK ? '' : BRAND_MARK });
  },

  onProfile() { wx.navigateTo({ url: '/pages/profile/profile' }); },
  onCoupons() { wx.navigateTo({ url: '/pages/scores/scores?view=benefits' }); }
});
