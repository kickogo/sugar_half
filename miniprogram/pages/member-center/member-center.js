'use strict';

const account = require('../../services/account');
const club = require('../../services/club');
const { TIERS, membership } = require('../../utils/tiers');
const titles = { tasks: '任务中心', rights: '会员权益', cards: '权益卡', balance: '会员余额' };

Page({
  data: {
    loading: true, error: false, view: 'rights', focus: 'all', member: null,
    tiers: TIERS, selected: TIERS[0], scores: null
  },

  onLoad(options = {}) {
    const view = Object.prototype.hasOwnProperty.call(titles, options.view) ? options.view : 'rights';
    const focus = ['discount', 'points'].includes(options.focus) ? options.focus : 'all';
    this._selection = TIERS[Number(options.level) - 1];
    this.setData({ view, focus, selected: this._selection || TIERS[0] });
    wx.setNavigationBarTitle({ title: titles[view] });
  },

  onShow() {
    this._visit = {};
    return this.onRetry();
  },

  onHide() { this._visit = null; },
  onUnload() { this._visit = null; },

  async onRetry() {
    if (!this._visit || this._visit.loading) return;
    const visit = this._visit;
    visit.loading = true;
    this.setData({ loading: true, error: false, scores: null, member: null });
    try {
      const member = membership(await club.summary());
      if (this._visit !== visit) return;
      let scores = member && member.scores;
      if (!member && this.data.view === 'tasks') scores = (await account.getProfile()).scores;
      const selected = this._selection || (member && member.tier) || TIERS[0];
      if (this._visit === visit) this.setData({ member, selected, scores, loading: false });
    } catch (_) {
      if (this._visit === visit) this.setData({ error: true, loading: false });
    } finally {
      visit.loading = false;
    }
  },

  onTier(event) {
    const selected = TIERS[Number(event.currentTarget.dataset.level) - 1];
    if (selected) {
      this._selection = selected;
      this.setData({ selected });
    }
  },

  onRights() { wx.navigateTo({ url: '/pages/member-center/member-center?view=rights' }); },
  onMemberCode() { wx.switchTab({ url: '/pages/member-code/member-code' }); },
  onShop() { wx.switchTab({ url: '/pages/goods/goods' }); },
  onGifts() { wx.navigateTo({ url: '/pages/gifts/gifts?view=cards' }); },
  onRedeem() { wx.navigateTo({ url: '/pages/gifts/gifts?view=redeem' }); },
  onScores() { wx.navigateTo({ url: '/pages/scores/scores' }); },
  onCoupons() { wx.navigateTo({ url: '/pages/gifts/gifts?view=welcome' }); },
  onMyCoupons() { wx.navigateTo({ url: '/pages/scores/scores?view=benefits' }); }
});
