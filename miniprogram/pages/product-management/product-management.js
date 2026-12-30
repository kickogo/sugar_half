'use strict';

const staffService = require('../../services/staff');
const catalog = require('../../services/catalog-admin');

const { CATEGORIES, BATCH_LIMIT, planBatch, groupSources, sizePreview, summary, scopes, cakeSpec } = require('../../utils/catalog-maintenance');
const batchNames={selection:'已选商品',on:'批量上架',off:'批量下架',category:'调整分类',price:'统一售价',spec:'批量设置规格'};
function describeSpec(source) {
  const spec=source.specConfig;
  const top=(spec.filling||[]).join('、');
  return {
    size:sizePreview(source),
    top:(spec.filling2?'上层 · ':'单层 · ')+top,
    bottom:spec.filling2?'下层 · '+spec.filling2.join('、'):''
  };
}
function formatProduct(item) {
  return {
    specText:summary(item.specConfig), checked:false,
    goodsId: item.goodsId, version: item.version, status: item.status,
    name: item.name || '未命名商品', imageUrl: item.imageUrl || '', category: item.category || '未分类',
    priceText: Number.isSafeInteger(item.priceCents) && item.priceCents >= 0
      ? '¥' + (item.priceCents / 100).toFixed(2) : '价格待修正',
    statusText: item.status === 1 ? '已上架' : '已下架'
  };
}

function emptyList(listState) {
  return {
    listState, listError: '', loadMoreError: '', items: [], cursor: null, hasMore: false,
    loadingMore: false, operatingId: ''
  };
}

const pairCategories = [{ id: '', name: '始终优先' }, ...CATEGORIES.map(({ id, name }) => ({ id, name: '含' + name }))];
const pairLimits = Array.from({ length: catalog.MAX_LIMIT }, (_, index) => (index + 1) + ' 款');

function emptyPairings(pairState = '') {
  return {
    pairState, pairError: '', pairVersion: 0, pairDirty: false, pairChoosing: false,
    pairEnabled: false, pairLimit: 1, pairRules: [], pairTarget: 0
  };
}

// 全店指定先于分类匹配，组内顺序由管理员调整。
function orderedRules(rules) {
  const sorted = [...rules.filter(row => !row.category), ...rules.filter(row => row.category)];
  return sorted.map((row, index) => ({
    ...row, key: JSON.stringify([row.goodsId, row.category]),
    categoryIndex: pairCategories.findIndex(category => category.id === row.category),
    up: index > 0 && !!row.category === !!sorted[index - 1].category,
    down: index + 1 < sorted.length && !!row.category === !!sorted[index + 1].category
  }));
}

Page({
  data: {
    capabilityState: 'idle', capabilityError: '', authorized: false,
    category:'', categories:[{id:'',name:'全部商品'},...CATEGORIES], targetCategories:CATEGORIES,
    batchMode:false,batchPanel:'',selectedRows:[],selectedCount:0,allChecked:false,scopes,
    queryKeyword: '', keyword: '', statusFilter: '',
    filters: [{ value: '', label: '全部' }, { value: '1', label: '已上架' }, { value: '0', label: '已下架' }],
    ...emptyList('idle'), ...emptyPairings(), pairCategories, pairLimits, pairMaxRules: catalog.MAX_RULES
  },

  onLoad() {
    this._active = true;
    this._skipFirstShow = true;
    this._capabilitySequence = 0;
    this._listSequence = 0;
    this._statusSequence = 0;
    return this.checkCapabilities();
  },

  onShow() {
    this._active = true;
    if (this._skipFirstShow) {
      this._skipFirstShow = false;
      return;
    }
    return this.checkCapabilities();
  },

  onHide() { this.deactivate(); },
  onUnload() { this.deactivate(); },

  deactivate() {
    this._active = false;
    this._capabilitySequence += 1;
    this.clearProtected({ capabilityState: 'idle', capabilityError: '' });
  },

  clearProtected(extra) {
    this._listSequence += 1;
    this._statusSequence += 1;
    this._prompt = null;
    this._pairRequest = null;
    const filters = this._pairFilters;
    this._pairFilters = null;
    this._rows=new Map();
    this._selected=new Map();
    this._sources=[];this._productSources=[];
    this.setData({ authorized: false, batchMode:false,batchPanel:'',selectedRows:[],selectedCount:0,allChecked:false,
      sourcePreview:{},sources:[], ...emptyList('idle'), ...emptyPairings(), ...filters, ...extra });
  },

  async checkCapabilities() {
    if (!this._active) return;
    const sequence = ++this._capabilitySequence;
    this.clearProtected({ capabilityState: 'loading', capabilityError: '' });
    try {
      const capability = await staffService.getCapabilities();
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (!capability.canUseStaffWorkbench || !['admin', 'super_admin'].includes(capability.role)) return this.revokeAndExit('运营工作台已不可用');
      this.setData({ capabilityState: 'success', authorized: true });
      return this.loadProducts(true);
    } catch (error) {
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      this.clearProtected({ capabilityState: 'error', capabilityError: error.message || '权限校验失败' });
    }
  },

  revokeAndExit(message) {
    this.clearProtected({ capabilityState: 'error', capabilityError: message || '无法访问商品管理' });
    wx.showToast({ title: this.data.capabilityError, icon: 'none' });
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
  },

  canOperate() {
    return this._active && this.data.authorized && !this.data.operatingId && !this._prompt;
  },

  async onOpenPairings() {
    if (!this.canOperate() || this.data.batchMode || !['', 'error', 'conflict'].includes(this.data.pairState)) return;
    this.setData(emptyPairings('loading'));
    return this.requestPairings(false);
  },

  async requestPairings(save) {
    if (!this.canOperate() || this.data.pairChoosing) return;
    const { pairState, pairDirty, pairVersion, pairEnabled, pairLimit, pairRules } = this.data;
    if (save ? pairState !== 'ready' || !pairDirty : pairState !== 'loading') return;
    const request = this._pairRequest = {};
    if (save) this.setData({ pairState: 'saving', pairError: '' });
    try {
      const result = save ? await catalog.savePairings(pairVersion, {
        enabled: pairEnabled, limit: pairLimit, rules: pairRules.map(({ goodsId, category }) => ({ goodsId, category }))
      }) : await catalog.getPairings();
      if (this._pairRequest !== request) return;
      const { config, names, version } = result;
      const rows = config.rules.map(({ goodsId, category }) => ({
        goodsId, category, name: typeof names[goodsId] === 'string' && names[goodsId] || '商品不可用 · ' + goodsId
      }));
      this.setData({
        pairState: 'ready', pairVersion: version, pairEnabled: config.enabled, pairLimit: config.limit,
        pairRules: orderedRules(rows), pairDirty: false, pairError: ''
      });
      if (save) wx.showToast({ title: '推荐设置已保存', icon: 'success' });
    } catch (error) {
      if (this._pairRequest !== request) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      const conflict = save && error.code === 'VERSION_CONFLICT';
      this.setData({
        pairState: conflict ? 'conflict' : save ? 'ready' : 'error',
        pairError: conflict ? '其他管理员已更新设置，请重新加载后再编辑。' : error.message || '推荐设置暂不可用'
      });
    }
  },

  onSavePairings() { return this.requestPairings(true); },

  onClosePairings() {
    if (!this.canOperate() || !this.data.pairState || this.data.pairState === 'saving') return;
    if (this.data.pairChoosing) return this.closePairPicker();
    const leave = () => {
      this._pairRequest = null;
      const filters = this._pairFilters;
      this._pairFilters = null;
      this.setData({ ...emptyPairings(), ...filters });
      if (filters) return this.loadProducts(true);
    };
    if (!this.data.pairDirty) return leave();
    const prompt = this._prompt = {};
    wx.showModal({
      title: '放弃未保存的修改？', content: '购物车仍使用上次保存的设置。', confirmText: '放弃修改',
      success: result => {
        if (this._prompt !== prompt) return;
        this._prompt = null;
        if (result.confirm) return leave();
      },
      fail: () => { if (this._prompt === prompt) this._prompt = null; }
    });
  },

  canEditPairs(choosing = false) {
    return this.canOperate() && this.data.pairState === 'ready' && this.data.pairChoosing === choosing;
  },

  onPairEnabled(e) {
    if (this.canEditPairs()) this.setData({ pairEnabled: !!e.detail.value, pairDirty: true, pairError: '' });
  },

  onPairLimit(e) {
    const index = Number(e.detail.value);
    if (this.canEditPairs() && pairLimits[index]) this.setData({ pairLimit: index + 1, pairDirty: true, pairError: '' });
  },

  onOpenPairPicker() {
    if (!this.canEditPairs() || this.data.pairRules.length >= catalog.MAX_RULES) return;
    // 复用商品列表的服务端搜索、游标和请求序号，退出后恢复原筛选。
    const { keyword, queryKeyword, category, statusFilter } = this.data;
    if (!this._pairFilters) this._pairFilters = { keyword, queryKeyword, category, statusFilter };
    this.setData({ pairChoosing: true, pairTarget: 0, keyword: '', queryKeyword: '', category: '', statusFilter: '1' });
    return this.loadProducts(true);
  },

  closePairPicker() {
    this._listSequence++;
    this.setData({ pairChoosing: false, ...emptyList('idle') });
  },

  onPairTarget(e) {
    const index = Number(e.detail.value);
    if (this.canEditPairs(true) && pairCategories[index]) this.setData({ pairTarget: index });
  },

  updatePairRules(rules) {
    if (new Set(rules.map(row => JSON.stringify([row.goodsId, row.category]))).size !== rules.length) {
      wx.showToast({ title: '该商品已设相同推荐条件', icon: 'none' });
      this.setData({ pairRules: this.data.pairRules });
      return false;
    }
    this.setData({ pairRules: orderedRules(rules), pairDirty: true, pairError: '' });
    return true;
  },

  onAddPair(e) {
    if (!this.canEditPairs(true) || this.data.pairRules.length >= catalog.MAX_RULES) return;
    const row = this._rows.get(e.currentTarget.dataset.id);
    if (!row || row.status !== 1 || row.archived) return;
    const rule = { goodsId: row.goodsId, name: row.name, category: pairCategories[this.data.pairTarget].id };
    if (this.updatePairRules([...this.data.pairRules, rule])) this.closePairPicker();
  },

  onChangePair(e) {
    if (!this.canEditPairs()) return;
    const { index, action } = e.currentTarget.dataset;
    const i = Number(index);
    const rules = this.data.pairRules.slice();
    const row = rules[i];
    if (!row) return;
    if (action === 'category') {
      const category = pairCategories[Number(e.detail.value)];
      if (!category || row.category === category.id) return;
      rules[i] = { ...row, category: category.id };
    } else if (action === 'remove') rules.splice(i, 1);
    else if ((action === 'up' || action === 'down') && row[action]) {
      const j = i + (action === 'up' ? -1 : 1);
      [rules[i], rules[j]] = [rules[j], rules[i]];
    } else return;
    this.updatePairRules(rules);
  },

  async loadProducts(reset = false) {
    if (!this.canOperate()) return;
    const { loadingMore, hasMore, cursor, statusFilter, queryKeyword } = this.data;
    if (!reset && (loadingMore || !hasMore || !cursor)) return;
    const sequence = ++this._listSequence;
    if (reset) this._rows.clear();
    this.setData(reset ? {...emptyList('loading'),allChecked:false} : { loadingMore: true, loadMoreError: '' });
    const status = statusFilter === '' ? undefined : Number(statusFilter);
    try {
      const result = await catalog.list({ keyword: queryKeyword, ...(this.data.category?{category:this.data.category}:{}), status, cursor: reset ? null : cursor });
      if (!this._active || !this.data.authorized || sequence !== this._listSequence) return;
      const items = [...this.data.items];
      const seen = new Set(items.map(item => item.goodsId));
      for (const row of result.items) {
        if (seen.has(row.goodsId)) continue;
        seen.add(row.goodsId);
        this._rows.set(row.goodsId,row);
        items.push({...formatProduct(row),checked:this._selected.has(row.goodsId)});
      }
      const next = result.hasMore && result.nextCursor && (reset || result.nextCursor !== cursor) ? result.nextCursor : null;
      this.setData({
        items, allChecked:items.length>0 && items.every(item=>item.checked), listState: items.length ? 'success' : 'empty',
        cursor: next, hasMore: Boolean(next), loadingMore: false
      });
    } catch (error) {
      if (!this._active || sequence !== this._listSequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      if (!reset && error.code === 'INVALID_CURSOR') return this.loadProducts(true);
      const message = error.message || '商品加载失败';
      if (reset) this.setData({ listState: 'error', listError: message });
      else this.setData({ loadingMore: false, loadMoreError: message });
    }
  },

  onKeywordInput(e) { this.setData({ keyword: e.detail.value }); },

  onSearch() {
    if (!this.canOperate()) return;
    this.setData({ queryKeyword: this.data.keyword.trim() });
    return this.loadProducts(true);
  },

  onClearFilters() {
    if (!this.canOperate()) return;
    this.setData({ keyword: '', queryKeyword: '', statusFilter: this.data.pairChoosing ? '1' : '', category:'' });
    return this.loadProducts(true);
  },

  onFilterTap(e) {
    if (!this.canOperate()) return;
    const value = String(e.currentTarget.dataset.value);
    if (value === this.data.statusFilter || !this.data.filters.some(item => item.value === value)) return;
    this.setData({ statusFilter: value });
    return this.loadProducts(true);
  },

  onCategoryTap(e) {
    const id=e.currentTarget.dataset.id;
    if (!this.canOperate() || this.data.category===id || !this.data.categories.some(item=>item.id===id)) return;
    this.setData({category:id});
    return this.loadProducts(true);
  },

  onClearKeyword() {
    if (!this.canOperate()) return;
    this.setData({keyword:'',queryKeyword:''});
    return this.loadProducts(true);
  },

  onBatchToggle() {
    if (!this.canOperate()) return;
    this._selected.clear();
    this.setData({batchMode:!this.data.batchMode,batchPanel:'',batchError:''});
    this.updateSelection();
  },

  updateSelection() {
    const items=this.data.items.map(row=>({...row,checked:this._selected.has(row.goodsId)}));
    const selectedRows=Array.from(this._selected.values(),row=>({goodsId:row.goodsId,name:row.name}));
    this.setData({items,selectedRows,selectedCount:selectedRows.length,
      allChecked:items.length>0 && items.every(item=>item.checked)});
  },

  onSelectOne(e) {
    if (!this.canOperate() || !this.data.batchMode) return;
    const id=e.currentTarget.dataset.id;
    if (this._selected.has(id)) this._selected.delete(id);
    else if (this._rows.has(id)) {
      if (this._selected.size>=BATCH_LIMIT) return wx.showToast({title:'每批最多 50 件',icon:'none'});
      this._selected.set(id,this._rows.get(id));
    }
    this.updateSelection();
    if (!this._selected.size) this.setData({batchPanel:''});
  },

  onSelectAll() {
    if (!this.canOperate() || !this.data.batchMode) return;
    for (const item of this.data.items) {
      if (this.data.allChecked) this._selected.delete(item.goodsId);
      else if (this._selected.size<BATCH_LIMIT) this._selected.set(item.goodsId,this._rows.get(item.goodsId));
      else { wx.showToast({title:'已达每批 50 件上限',icon:'none'}); break; }
    }
    this.updateSelection();
  },

  onBatchOpen(e) {
    if (!this.canOperate() || !this.data.batchMode || !this._selected.size) return;
    const type=e.currentTarget.dataset.type;
    if (!batchNames[type]) return;
    const reference=this._selected.values().next().value;
    const choices=[{name:'常用双层蛋糕（按首件起售价）',priceCents:reference.priceCents,specConfig:cakeSpec()}];
    const seen=new Set();
    for (const row of [...this._selected.values(),...this._rows.values()]) {
      if (!row.specConfig || seen.has(row.goodsId)) continue;
      seen.add(row.goodsId);
      choices.push(row);
    }
    this._productSources=choices;
    this._sources=[choices[0],...groupSources(wx,'layers'),...choices.slice(1)];
    this.setData({batchPanel:type,batchTitle:batchNames[type],batchError:'',batchPrice:'',
      categoryIndex:-1,sourceIndex:0,sources:this._sources.map(item=>item.name),scopeIndex:0,sourcePreview:describeSpec(choices[0])});
    if (type==='on' || type==='off') this.onConfirmBatch();
  },

  onBatchClose() {
    if (this.canOperate()) this.setData({batchPanel:'',batchError:''});
  },

  onBatchPrice(e) { this.setData({batchPrice:e.detail.value,batchError:''}); },
  onPickCategory(e) { this.setData({categoryIndex:Number(e.detail.value),batchError:''}); },
  onPickScope(e) {
    const scopeIndex=Number(e.currentTarget.dataset.index);
    if (this.data.scopeIndex===scopeIndex || !scopes[scopeIndex]) return;
    const [first,...rows]=this._productSources;
    this._sources=[first,...groupSources(wx,scopes[scopeIndex].id),...rows];
    this.setData({scopeIndex,sourceIndex:0,sources:this._sources.map(item=>item.name),
      sourcePreview:describeSpec(first),batchError:''});
  },
  onPickSource(e) {
    const index=Number(e.detail.value);
    if (this._sources[index]) this.setData({sourceIndex:index,sourcePreview:describeSpec(this._sources[index]),batchError:''});
  },

  onConfirmBatch() {
    if (!this.canOperate() || !this.data.batchMode || !this._selected.size) return;
    const {batchPanel:type,batchTitle,scopeIndex,sourceIndex,categoryIndex,batchPrice}=this.data;
    const value=type==='price'?batchPrice:CATEGORIES[categoryIndex]?.id;
    const scope=scopes[scopeIndex];
    const source=this._sources[sourceIndex];
    let jobs;
    try {
      jobs=planBatch(Array.from(this._selected.values()),{type,value,scope:scope.id,source:source.specConfig,sourcePriceCents:source.priceCents});
    } catch(error) {
      if (type==='on' || type==='off') {
        this.setData({batchPanel:''});
        wx.showToast({title:error.message,icon:'none'});
      } else this.setData({batchError:error.message});
      return;
    }
    const detail=type==='price'?'统一起售价为 ¥'+(jobs[0].product.priceCents/100).toFixed(2):
      type==='category'?'移至「'+CATEGORIES[categoryIndex].name+'」':
      type==='spec'?scope.name+(scope.id==='double'?'':' · '+source.name):
      type==='on'?'顾客将可以购买这些商品':'下架后顾客将无法购买';
    const names=jobs.slice(0,3).map(job=>this._selected.get(job.goodsId).name).join('、');
    const prompt=this._prompt={};
    const release=()=>{
      if (this._prompt!==prompt) return false;
      this._prompt=null;
      if (type==='on'||type==='off') this.setData({batchPanel:''});
      return true;
    };
    wx.showModal({title:batchTitle+' · '+jobs.length+' 件',content:names+(jobs.length>3?' 等':'')+'\n'+detail+'。确认后立即生效。',
      confirmText:'确认修改',confirmColor:'#99253b',fail:release,success:result=>{
        if (release() && result.confirm) return this.submitBatch(jobs);
      }});
  },

  async submitBatch(jobs) {
    if (!this.canOperate() || !this.data.batchMode) return;
    const sequence=++this._statusSequence;
    this.setData({operatingId:'batch'});
    try {
      const result=await catalog.batch(jobs);
      if (!this._active || sequence!==this._statusSequence) return;
      if (result.count!==jobs.length) throw new Error('请刷新核对修改结果');
      this.setData({operatingId:''});
      this.onBatchToggle();
      wx.showToast({title:'已更新 '+jobs.length+' 件',icon:'success'});
      return this.loadProducts(true);
    } catch(error) {
      if (!this._active || sequence!==this._statusSequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({operatingId:'',batchPanel:''});
      wx.showToast({title:error.message||'保存失败，请刷新后重试',icon:'none'});
      if (error.code==='VERSION_CONFLICT') {
        this.onBatchToggle();
        return this.loadProducts(true);
      }
    }
  },

  onReachBottom() {
    if (this.data.pairState && !this.data.pairChoosing) return;
    if (!this.data.loadMoreError) return this.loadProducts();
  },
  onRetry() { return this.checkCapabilities(); },
  onRetryList() { return this.loadProducts(true); },
  onRetryMore() { return this.loadProducts(); },

  onNewProduct() {
    if (this.canOperate()) wx.navigateTo({ url: '/pages/product-edit/product-edit'+
      (this.data.category?'?category='+encodeURIComponent(this.data.category):'') });
  },

  onEditProduct(e) {
    const id = e.currentTarget.dataset.id;
    if (!this.canOperate() || !this.data.items.some(row => row.goodsId === id)) return;
    const mode=e.currentTarget.dataset.mode;
    const key=mode==='copy'?'copyFrom':'id';
    wx.navigateTo({ url:'/pages/product-edit/product-edit?'+key+'='+encodeURIComponent(id)+(mode==='spec'?'&tab=spec':'') });
  },

  onToggleStatus(e) {
    if (!this.canOperate() || this.data.loadingMore) return;
    const item = this.data.items.find(row => row.goodsId === e.currentTarget.dataset.id);
    if (!item) return;
    const nextStatus = item.status === 1 ? 0 : 1;
    const prompt = this._prompt = {};
    wx.showModal({
      title: nextStatus ? '确认上架' : '确认下架',
      content: '「' + item.name + '」' + (nextStatus ? '上架后顾客即可查看和购买。' : '下架后顾客将无法查看该商品。'),
      confirmText: nextStatus ? '上架' : '下架',
      confirmColor: '#ad304c',
      success: result => {
        if (this._prompt !== prompt) return;
        this._prompt = null;
        if (result.confirm) return this.submitStatus(item, nextStatus);
      },
      fail: () => {
        if (this._prompt !== prompt) return;
        this._prompt = null;
        wx.showToast({ title: '确认框打开失败，请重试', icon: 'none' });
      }
    });
  },

  async submitStatus(item, status) {
    if (!this.canOperate() || !this.data.items.some(row => row.goodsId === item.goodsId && row.version === item.version && row.status === item.status)) return;
    const sequence = ++this._statusSequence;
    this.setData({ operatingId: item.goodsId });
    try {
      const result = await catalog.setStatus(item.goodsId, item.version, status);
      if (!this._active || !this.data.authorized || sequence !== this._statusSequence) return;
      const stored=this._rows.get(item.goodsId);
      if (stored) Object.assign(stored,{status:result.status,version:result.version});
      const shouldRemain = this.data.statusFilter === '' || Number(this.data.statusFilter) === result.status;
      const items = shouldRemain
        ? this.data.items.map(row => row.goodsId === item.goodsId ? { ...row, status: result.status, version: result.version, statusText: result.status === 1 ? '已上架' : '已下架' } : row)
        : this.data.items.filter(row => row.goodsId !== item.goodsId);
      this.setData({ items, listState: items.length ? 'success' : 'empty', operatingId: '' });
      wx.showToast({ title: status ? '已上架' : '已下架', icon: 'success' });
      if (!items.length && this.data.hasMore) return this.loadProducts(true);
    } catch (error) {
      if (!this._active || sequence !== this._statusSequence) return;
      this.setData({ operatingId: '' });
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      wx.showToast({ title: error.message || '操作失败', icon: 'none' });
      if (error.code === 'VERSION_CONFLICT') return this.loadProducts(true);
    }
  }
});

module.exports = { formatProduct };
