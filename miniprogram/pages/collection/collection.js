'use strict';

const club = require('../../services/club');
const { readProgress } = require('./progress');
const cart = require('../../services/cart');
const { trackCartWrite } = require('../../utils/cart-activity');
const catalog = require('../../services/catalog');
const { requestAll } = require('../goods/catalog-intent');
const { formatMoney, normalizeSpecOptions, defaultSpec, isSelectableSpec, calculatePriceCents } = require('../../utils/goods-spec');

// 规格留在页面实例中，模板只接收可见商品的展示字段。
function cardsOf(products, sort, ascending, ids, filter) {
  if (!products) return [];
  const rows = Array.from(products.values()).filter(item =>
    !ids || filter === 'all' || ids.has(item.goodsId) === (filter === 'lit'));

  rows.sort((a, b) => {
    if (sort === 'sold') return (b.buyCount || 0) - (a.buyCount || 0);
    if (sort === 'price') return (ascending ? 1 : -1) * (a.priceCents - b.priceCents);
    if (sort === 'new') return (b.createdAt || 0) - (a.createdAt || 0);
    return Number(b.isRecommend === true) - Number(a.isRecommend === true);
  });
  return rows.map(item => ({
    goodsId:item.goodsId, name:item.name, price:formatMoney(item.priceCents), canAdd:!!item.specConfig,
    image:item.imageUrl || '', sold:Number.isSafeInteger(item.buyCount) ? item.buyCount : 0,
    lit:!!ids && ids.has(item.goodsId)
  }));
}

Page({
  data: {
    loading:true, failed:false, cards:[], hasMore:false, loadingMore:false, moreError:false,
    progress:null, progressStatus:'loading', claiming:0, rulesOpen:false, filter:'all',
    sortOptions:['综合排序','销量优先','价格从低到高','价格从高到低','新品优先'], sortIndex:0,
    sort:'default', ascending:true, searchText:'', adding:''
  },
  onShow() {
    this._visible = true;
    this._visit = {};
    this._opening = false;
    if (!this._adding && this.data.adding) this.setData({ adding:'' });
    const goods = !this._goods || this.data.loading ? this.loadSelection() : null;
    return Promise.all([goods, this.loadProgress()]);
  },
  onHide() {
    this._visible = false;
    this._visit = null;
    this._progressRequest = null;
    this._request = null;
    clearTimeout(this._timer);
    this._timer = null;
    if (this.data.loadingMore) this.setData({ loadingMore:false });
  },
  onUnload() { this.onHide(); },

  currentCards(filter = this.data.filter) {
    return cardsOf(this._goods, this.data.sort, this.data.ascending, this._lit, filter);
  },
  showProgress(value) {
    const { ids, summary } = readProgress(value);
    this._lit = ids;
    this.setData({ progress:summary, progressStatus:'ready', cards:this.currentCards() });
  },
  async loadProgress() {
    if (!this._visible || this._progressRequest) return;
    const request = this._progressRequest = {};
    this._lit = null;
    this.setData({ progress:null, progressStatus:'loading', claiming:0, cards:this.currentCards() });
    try {
      if (this._claim && this._claim !== this._visit && this._writePending) await this._writePending.catch(() => {});
      if (this._progressRequest !== request) return;
      const value = await club.collection();
      if (this._progressRequest === request) this.showProgress(value);
    } catch (error) {
      if (this._progressRequest !== request) return;
      const disabled = ['CLUB_DISABLED','FORBIDDEN_ACTION'].includes(error.code);
      this.setData({ progressStatus:disabled ? 'disabled' : 'error', filter:'all' });
    } finally {
      if (this._progressRequest === request) this._progressRequest = null;
    }
  },
  async onClaim(event) {
    const threshold = Number(event.currentTarget.dataset.threshold);
    const { progress } = this.data;
    if (!this._visible || this._claim || !progress ||
        !progress.rewards.some(row => row.threshold === threshold && row.ready)) return;
    const claim = this._claim = this._visit;
    this.setData({ claiming:threshold });
    try {
      const result = await (this._writePending = club.claimCollection(threshold));
      if (!this._visible || this._claim !== claim) return;
      if (this._visit !== claim) return this.loadProgress();
      this.showProgress(result);
      wx.showToast({ title:result.awarded ? '已领取 ' + result.awarded + ' 积分' : '该奖励已领取', icon:'none' });
    } catch (error) {
      if (!this._visible || this._claim !== claim) return;
      if (this._visit !== claim) return this.loadProgress();
      const title = error.code === 'COLLECTION_NOT_READY' ? '收集进度已更新' :
        error.code === 'MEMBER_INACTIVE' ? '会员已暂停，请联系门店' : '请查看最新领取状态';
      wx.showToast({title,icon:'none'});
      // 写入可能已成功，只复查进度，不自动重新领取。
      await this.loadProgress();
    } finally {
      if (this._claim === claim) {
        this._claim = null;
        this._writePending = null;
        if (this._visible) this.setData({ claiming:0 });
      }
    }
  },
  onRules() { this.setData({rulesOpen:!this.data.rulesOpen}); },
  onLedger() { wx.navigateTo({url:'/pages/scores/scores?view=ledger'}); },
  onFilter(e) {
    const filter = e.currentTarget.dataset.filter;
    if (!['all','lit','unlit'].includes(filter) || (!this._lit && filter !== 'all')) return;
    this.setData({ filter, cards:this.currentCards(filter) });
  },
  loadSelection() { return this.fetchCards(false); },
  loadMore() { return this.fetchCards(true); },
  onReachBottom() { if (!this.data.moreError) return this.loadMore(); },
  async fetchCards(append) {
    if (!this._visible || this._request || (append && (this.data.loading || !this.data.hasMore))) return;
    const request = this._request = {};
    this.setData(append ? { loadingMore:true, moreError:false } :
      { loading:true, failed:false, hasMore:false, moreError:false, cards:[] });
    try {
      const response = await catalog.list({
        keyword:this.data.searchText.trim(), cursor:append ? this._cursor : undefined
      });
      if (this._request !== request) return;
      const result = response && response.result;
      const page = result && result.data;
      if (!result || result.success !== true || !page || !Array.isArray(page.items)) throw new Error('商品加载失败');
      const products = append ? new Map(this._goods) : new Map();
      for (const item of page.items) {
        if (!item || typeof item.goodsId !== 'string' || !item.goodsId.trim() ||
            typeof item.name !== 'string' || !item.name.trim() || !Number.isSafeInteger(item.priceCents) ||
            item.priceCents < 0) throw new Error('商品信息不完整');
        products.set(item.goodsId, item);
      }
      this._goods = products;
      const cursor = typeof page.nextCursor === 'string' && page.nextCursor;
      const hasMore = page.hasMore === true && !!cursor && (!append || cursor !== this._cursor);
      this._cursor = hasMore ? cursor : undefined;
      this.setData({
        cards:this.currentCards(), hasMore, loading:false, loadingMore:false
      });
    } catch (_) {
      if (this._request !== request) return;
      this.setData(append ? { loadingMore:false, moreError:true } : { loading:false, failed:true });
    } finally {
      if (this._request === request) this._request = null;
    }
  },
  onSortPick(event) {
    const index = Number(event.detail.value);
    const sort = ['default','sold','price','price','new'][index];
    if (!sort) return;
    const ascending = index !== 3;
    this.setData({ sort, ascending, sortIndex:index, cards:cardsOf(this._goods, sort, ascending, this._lit, this.data.filter) });
  },
  onSearch(e) {
    clearTimeout(this._timer);
    this._request = null;
    this._goods = null;
    this.setData({ searchText:e.detail.value, cards:[], loading:true, loadingMore:false });
    this._timer = setTimeout(() => this.onSubmitSearch(), 300);
  },
  onSubmitSearch() {
    if (!this._timer) return;
    clearTimeout(this._timer);
    this._timer = null;
    return this.loadSelection();
  },
  onClear() {
    this.onSearch({ detail:{ value:'' } });
    return this.onSubmitSearch();
  },
  onOpenCart() { wx.switchTab({ url: '/pages/cart/cart' }); },
  async onAdd(event) {
    const id = event.currentTarget.dataset.goodsId;
    const item = this._goods && this._goods.get(id);
    if (!this._visible || !item || this._adding) return;
    const options = normalizeSpecOptions(item.specConfig);
    const spec = defaultSpec(options);
    if (!isSelectableSpec(spec, options) || !Number.isSafeInteger(calculatePriceCents(item.priceCents,spec,options))) {
      this.onChooseCake(event);
      return;
    }
    this._adding = true;
    this.setData({ adding:id });
    try {
      await trackCartWrite(cart.sync({items:[{goodsId:id,quantity:1,spec}]}));
      if (this._visible) wx.showToast({title:'已按默认规格加购',icon:'none'});
    } catch (_) {
      if (this._visible) wx.showToast({title:'请查看购物车确认结果',icon:'none'});
    } finally {
      this._adding = false;
      if (this._visible) this.setData({ adding:'' });
    }
  },
  onPhotoError(event) {
    const id = event.currentTarget.dataset.goodsId;
    const index = this.data.cards.findIndex(card => card.goodsId === id);
    if (index >= 0 && this._goods && this._goods.has(id)) this._goods.get(id).imageUrl = '';
    if (index >= 0) this.setData({ ['cards[' + index + '].image']: '' });
  },
  onChooseCake(event) {
    const id = event.currentTarget.dataset.goodsId;
    if (this._opening || !this.data.cards.some(card => card.goodsId === id)) return;
    this._opening = true;
    wx.navigateTo({
      url: '/pages/goods-detail/goods-detail?id=' + encodeURIComponent(id),
      fail: () => {
        this._opening = false;
        wx.showToast({ title: '暂时无法打开，请重试', icon: 'none' });
      }
    });
  },
  onAllCakes() {
    if (this._opening) return;
    this._opening = true;
    const cancel = requestAll();
    wx.switchTab({
      url: '/pages/goods/goods',
      fail: () => {
        cancel();
        this._opening = false;
        if (this._visible) wx.showToast({ title:'暂时无法打开，请重试', icon:'none' });
      }
    });
  }
});
