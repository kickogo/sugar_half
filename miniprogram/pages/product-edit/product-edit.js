'use strict';

const staffService = require('../../services/staff');
const storage = require('../../services/storage');
const catalog = require('../../services/catalog-admin');

const { CATEGORIES, cakeSpec } = require('../../utils/catalog-maintenance');
const { SECTIONS, defaultForm, toForm, toProduct, specForm, copyUpper, copyForm, minimumYuan, attributes } = require('./spec-form');

const GROUP_TYPES=[{key:'fillingPair',label:'双层夹馅'},...SECTIONS];
function groupOptions(form,key) {
  return key==='fillingPair'
    ? {upper:form.specConfig.filling,lower:form.specConfig.filling2}
    : form.specConfig[key];
}

function safeDecode(value) { try { return decodeURIComponent(value); } catch (_) { return ''; } }
function categoryState(id) {
  const categories = CATEGORIES.slice();
  if (id && !categories.some(item => item.id === id)) categories.push({ id, name: id });
  return { categories, categoryIndex: categories.findIndex(item => item.id === id) };
}

function emptyEditor() {
  return {
    ...categoryState('birthday'), showExtras: false, showSources: false, sourceName: '',
    showGroups: false, groupKey: 'filling', groupName: '', groupType: '', groupIndex: 0,
    groupLabels: [], groups: [], groupBusy: false, groupError: '', groupPreview: '',
    copyProduct: false, sources: [], sourceState: '', sourceError: '', sourceCursor: null,
    authorized: false, version: 0, loadState: 'idle', loadError: '',
    submitting: false, submitError: '', uploading: false, dirty: false, form: defaultForm()
  };
}

Page({
  data: {
    capabilityState: 'idle', capabilityError: '', goodsId: '', copyFrom: '', specTab: false, sections: [SECTIONS[1], SECTIONS[2], SECTIONS[0], ...SECTIONS.slice(3)],
    ...emptyEditor()
  },

  onLoad(options) {
    this._active = true;
    this._skipFirstShow = true;
    this._sequence = 0;
    this._capabilitySequence = 0;
    const goodsId = safeDecode((options && options.id) || '');
    const copyFrom = goodsId ? '' : safeDecode((options && options.copyFrom) || '');
    this._category = safeDecode(options && options.category || '');
    this.setData({ goodsId, copyFrom, specTab: !!options && options.tab === 'spec' });
    if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: goodsId ? '编辑商品' : copyFrom ? '复制新增' : '新增商品' });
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
    this.clearProtected('idle');
  },

  clearProtected(capabilityState, capabilityError = '') {
    this._sequence += 1;
    this._prompt = this._sourceRequest = null;
    this._picker = null;
    this._reload = null;
    clearTimeout(this._backTimer);
    if (this.data.dirty && wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
    this.setData({ ...emptyEditor(), capabilityState, capabilityError });
  },

  async checkCapabilities() {
    if (!this._active) return;
    const sequence = ++this._capabilitySequence;
    this.clearProtected('loading');
    try {
      const capability = await staffService.getCapabilities();
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (!capability.canUseStaffWorkbench || !['admin', 'super_admin'].includes(capability.role)) return this.revokeAndExit('运营工作台已不可用');
      this.setData({ capabilityState: 'success', authorized: true });
      if (this.data.goodsId || this.data.copyFrom) return this.loadProduct();
      const selected = CATEGORIES.find(item => item.id === this._category);
      if (selected) this.setData({ 'form.category': selected.id, ...categoryState(selected.id) });
      this.setData({ loadState: 'success' });
    } catch (error) {
      if (!this._active || sequence !== this._capabilitySequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      this.clearProtected('error', error.message || '权限校验失败');
    }
  },

  revokeAndExit(message) {
    this._capabilitySequence += 1;
    this.clearProtected('error', message || '无法访问商品管理');
    wx.showToast({ title: this.data.capabilityError, icon: 'none' });
    wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/my/my' }) });
  },

  async loadProduct() {
    const id = this.data.goodsId || this.data.copyFrom;
    if (!this._active || !this.data.authorized || !id) return;
    const sequence = ++this._sequence;
    if (this.data.dirty && wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
    this.setData({ loadState: 'loading', loadError: '', submitError: '', dirty: false });
    try {
      const result = await catalog.get(id);
      if (!this._active || sequence !== this._sequence) return;
      const form = this.data.goodsId ? toForm(result.product) : copyForm(result.product);
      this.setData({ loadState: 'success', version: this.data.goodsId ? result.product.version : 0,
        form, ...categoryState(form.category) });
    } catch (error) {
      if (!this._active || sequence !== this._sequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({ loadState: 'error', loadError: error.message || '商品加载失败' });
    }
  },

  onRetry() { return this.checkCapabilities(); },

  onRetryProduct() {
    if (!this._active || !this.data.authorized || this.data.submitting || this.data.uploading || this._reload || this._picker) return;
    if (!this.data.dirty) return this.loadProduct();
    const prompt = this._reload = {};
    wx.showModal({
      title: '重新加载商品',
      content: '本次未保存的修改将丢失，确定继续吗？',
      confirmText: '重新加载',
      success: result => {
        if (this._reload !== prompt) return;
        this._reload = null;
        if (result.confirm) return this.loadProduct();
      },
      fail: () => { if (this._reload === prompt) this._reload = null; }
    });
  },

  canEdit() {
    return this._active && this.data.authorized && this.data.loadState === 'success'
      && !this.data.submitting && !this._reload && !this._picker && !this.data.groupBusy && !this._prompt && this.data.sourceState !== 'copying';
  },

  markDirty(patch) {
    if (!this.canEdit()) return;
    if (!this.data.dirty && wx.enableAlertBeforeUnload) {
      wx.enableAlertBeforeUnload({ message: '商品尚未保存，确认离开吗？' });
    }
    this.setData({ ...patch, dirty: true });
  },

  onFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    if (field === 'priceYuan' && this.data.form.specConfig.size.length === 1) {
      return this.markDirty({ 'form.priceYuan': e.detail.value, 'form.specConfig.size[0].priceYuan': e.detail.value });
    }
    if (['name', 'category', 'desc', 'addonPriceYuan'].includes(field)) this.markDirty({ ['form.' + field]: e.detail.value });
  },

  onRecommendChange(e) { this.markDirty({ 'form.isRecommend': e.detail.value }); },

  onAddonChange(e) { this.markDirty({ 'form.addonEnabled': e.detail.value }); },

  onCategoryChange(e) {
    const index = Number(e.detail.value);
    const category = this.data.categories[index];
    if (category) this.markDirty({ 'form.category': category.id, categoryIndex: index });
  },

  onTabChange(e) {
    if (!this.canEdit()) return;
    this._sourceRequest = null;
    this.setData({ specTab: e.currentTarget.dataset.tab === 'spec', showSources: false, sourceState: '' });
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },

  onExtrasToggle() {
    if (this.canEdit()) this.setData({ showExtras: !this.data.showExtras });
  },

  confirmReplace(title, content, onConfirm, confirmText = '确认替换') {
    if (!this.canEdit() || this.data.uploading) return;
    const prompt = this._prompt = {};
    wx.showModal({
      title, content, confirmText,
      success: result => {
        if (this._prompt !== prompt) return;
        this._prompt = null;
        if (result.confirm && this.canEdit()) return onConfirm();
      },
      fail: () => { if (this._prompt === prompt) this._prompt = null; }
    });
  },

  onCopyUpper() {
    this.confirmReplace('复制上层口味？', '下层现有口味将被替换。复制后仍可分别调整。', () => {
      this.markDirty({ 'form.specConfig.filling2': copyUpper(this.data.form.specConfig) });
    });
  },

  onOpenGroups(e) {
    if (!this.canEdit() || this.data.uploading) return;
    const key = e.currentTarget.dataset.key;
    if (!GROUP_TYPES.some(section => section.key === key)) return;
    this.setData({ showGroups: true, groupKey: key, groupName: '', groupError: '' });
    this.refreshGroups();
  },

  refreshGroups() {
    const { groupKey, form } = this.data;
    const type = groupKey === 'filling2' ? 'filling' : groupKey;
    const sections = GROUP_TYPES;
    const index = sections.findIndex(section => section.key === groupKey);
    const labels = sections.map(section => section.label);
    const preview = groupKey==='fillingPair' ? attributes.pairPreview(groupOptions(form,groupKey)) : form.specConfig[groupKey].map(item => groupKey === 'size'
      ? item.name + ' ¥' + (item.priceYuan || '待填')
      : item.name + (Number(item.priceYuan) > 0 ? ' +¥' + item.priceYuan : '')).join(' · ');
    try {
      const groups = attributes.list(wx).filter(item => item.key === type);
      this.setData({ groups, groupType: type, groupLabels: labels, groupIndex: index, groupPreview: preview });
    } catch (error) {
      this.setData({ groups: [], groupError: error.message || '属性组读取失败' });
    }
  },

  onGroupType(e) {
    if (!this.canEdit()) return;
    const section = GROUP_TYPES[Number(e.detail.value)];
    if (section) this.onOpenGroups({ currentTarget: { dataset: { key: section.key } } });
  },

  onCloseGroups() {
    if (this.canEdit()) this.setData({ showGroups: false, groups: [], groupName: '', groupError: '', groupPreview: '' });
  },

  onGroupName(e) {
    if (this.canEdit() && this.data.showGroups) this.setData({ groupName: e.detail.value, groupError: '' });
  },

  async writeGroup(work, successText) {
    if (!this.canEdit() || !this.data.showGroups) return;
    const sequence = this._sequence;
    this.setData({ groupBusy: true, groupError: '' });
    try {
      await work();
      if (!this._active || sequence !== this._sequence) return;
      this.setData({ groupName: '' });
      wx.showToast({ title: successText, icon: 'none' });
    } catch (error) {
      if (!this._active || sequence !== this._sequence) return;
      this.setData({ groupError: error.message || '属性组操作失败，请稍后重试' });
    } finally {
      if (this._active && sequence === this._sequence) {
        this.setData({ groupBusy: false });
        this.refreshGroups();
      }
    }
  },

  onSaveGroup() {
    const { groupName, groups, groupKey, form } = this.data;
    const name = groupName.trim();
    if (!name) return this.setData({ groupError: '请先填写属性组名称' });
    const old = groups.find(group => group.name === name);
    if (!old) {
      try {
        if (attributes.list(wx).some(item => item.name === name && item.key !== this.data.groupType)) {
          return this.setData({ groupError: '其他类型已使用该组名，请更换名称' });
        }
      } catch (error) {
        return this.setData({ groupError: error.message || '属性组读取失败' });
      }
    }
    const save = () => this.writeGroup(() => attributes.save(wx, groupKey, name,
      groupOptions(form,groupKey), old ? old.version : 0), old ? '已更新属性组' : '已保存属性组');
    if (!old) return save();
    this.confirmReplace('覆盖同名属性组？', '将用当前选项覆盖「' + name + '」，已设置的商品不受影响。', save, '确认覆盖');
  },

  onDeleteGroup(e) {
    const group = this.data.groups[Number(e.currentTarget.dataset.index)];
    if (!group || !this.data.showGroups) return;
    this.confirmReplace('删除属性组？', '删除「' + group.name + '」后，已设置的商品不受影响。',
      () => this.writeGroup(() => attributes.remove(wx, group), '已删除属性组'), '删除');
  },

  onUseGroup(e) {
    const { target, index } = e.currentTarget.dataset;
    const group = this.data.groups[Number(index)];
    if (!group || !this.data.showGroups) return;
    const section = SECTIONS.find(item => item.key === target);
    const label = target === 'both' ? '上下两层夹馅' : section && section.label;
    if (!label) return;
    this.confirmReplace('套用「' + group.name + '」？', '将替换' + label + (target === 'size' ? '及对应售价。' : '的选项。'), () => {
      try {
        const form = attributes.apply(this.data.form, group, target);
        this.markDirty({ form });
        this.onCloseGroups();
        wx.showToast({ title: '已套用，请核对后保存商品', icon: 'none' });
      } catch (error) {
        this.setData({ groupError: error.message || '无法使用此属性组' });
      }
    });
  },

  onSheetTap() {},

  applySpec(config, baseYuan) {
    const { doubleLayer, specConfig } = specForm(config, baseYuan);
    this.markDirty({ 'form.priceYuan': minimumYuan(specConfig.size), 'form.specConfig': specConfig, 'form.doubleLayer': doubleLayer, showSources: false });
    wx.showToast({ title: '规格已填入，请核对售价', icon: 'none' });
  },

  onCakeTemplate() {
    this.confirmReplace('使用常用蛋糕规格？', '将替换所有规格，包含 6、8、10 寸、双层夹心及配件加价。请核对各尺寸售价。', () => this.applySpec(cakeSpec(), this.data.form.priceYuan));
  },

  onToggleSources(e) {
    if (!this.canEdit()) return;
    this._sourceRequest = null;
    const copyProduct = !this.data.goodsId && !!e && e.currentTarget.dataset.purpose === 'product';
    this.setData({ showSources: !this.data.showSources, sourceName: '', copyProduct });
    if (this.data.showSources) return this.loadSources(false);
  },

  onSourceInput(e) {
    if (this.canEdit()) this.setData({ sourceName: e.detail.value });
  },

  onSearchSources() { return this.loadSources(false); },
  onMoreSources() { return this.loadSources(true); },

  async loadSources(more) {
    if (!this.canEdit() || !this.data.showSources || (more && !this.data.sourceCursor)) return;
    const request = this._sourceRequest = {};
    const keyword = more ? this._sourceQuery : this.data.sourceName.trim();
    this._sourceQuery = keyword;
    this.setData({ sourceError: '', sourceState: 'loading' });
    try {
      const result = await catalog.list({ keyword, pageSize: 10, cursor: more ? this.data.sourceCursor : undefined });
      if (request !== this._sourceRequest || !this._active) return;
      const sources = result.items.filter(row => row.goodsId !== this.data.goodsId)
        .map(({ goodsId, name }) => ({ goodsId, name }));
      this.setData({ sourceState: 'ready', sources: more ? [...this.data.sources, ...sources] : sources,
        sourceCursor: result.hasMore ? result.nextCursor : null });
    } catch (error) {
      if (request !== this._sourceRequest || !this._active) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      this.setData({ sourceState: 'error', sourceError: error.message || '获取商品失败，请重试' });
    }
  },

  onUseSource(e) {
    const row = this.data.sources.find(item => item.goodsId === e.currentTarget.dataset.id);
    if (!row || !this.data.showSources || this.data.sourceState !== 'ready') return;
    const copyProduct = this.data.copyProduct && !this.data.goodsId;
    const content = copyProduct ? '将用「' + row.name + '」的资料、图片、售价和规格覆盖当前输入。副本保存后默认下架。'
      : '将用「' + row.name + '」的全部规格和尺寸售价替换当前设置，名称和图片保持不变。';
    this.confirmReplace(copyProduct ? '复制已有商品？' : '从商品复制规格？', content, async () => {
      const request = this._sourceRequest = {};
      this.setData({ sourceState: 'copying' });
      try {
        const { product } = await catalog.get(row.goodsId);
        if (this._sourceRequest !== request || !this._active) return;
        this.setData({ sourceState: 'ready' });
        if (copyProduct) {
          const form = copyForm(product);
          this.markDirty({ form, ...categoryState(form.category), showSources: false, submitError: '' });
          wx.showToast({ title: '已复制，请修改后保存', icon: 'none' });
        } else {
          const baseYuan = Number.isSafeInteger(product.priceCents) ? (product.priceCents / 100).toFixed(2) : '';
          this.applySpec(product.specConfig, baseYuan);
        }
      } catch (error) {
        if (this._sourceRequest !== request || !this._active) return;
        if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
        this.setData({ sourceState: 'error', sourceError: error.message || '复制失败，请重试' });
      }
    });
  },

  onSpecInput(e) {
    const { key, index, field } = e.currentTarget.dataset;
    const section = SECTIONS.find(item => item.key === key);
    if (!section || !this.data.form.specConfig[key][index]) return;
    if (field !== 'name' && !(section.priced && field === 'priceYuan')) return;
    const changes = { ['form.specConfig.' + key + '[' + index + '].' + field]: e.detail.value };
    if (key === 'size' && field === 'priceYuan') {
      const sizes = this.data.form.specConfig.size.map((item, i) => i === Number(index) ? { ...item, priceYuan: e.detail.value } : item);
      changes['form.priceYuan'] = minimumYuan(sizes);
    }
    this.markDirty(changes);
  },

  onAddOption(e) {
    const key = e.currentTarget.dataset.key;
    const section = SECTIONS.find(item => item.key === key);
    if (!section || !this.canEdit()) return;
    const options = this.data.form.specConfig[key];
    if (options.length >= 30) return wx.showToast({ title: '每组最多添加 30 项', icon: 'none' });
    const next = [...options, { name: '', priceYuan: section.priced && key !== 'size' ? '0' : '' }];
    this.markDirty({ ['form.specConfig.' + key]: next, ...(key === 'size' ? { 'form.priceYuan': minimumYuan(next) } : {}) });
  },

  onRemoveOption(e) {
    const { key, index } = e.currentTarget.dataset;
    if (!this.canEdit() || !SECTIONS.some(item => item.key === key)) return;
    const options = this.data.form.specConfig[key].filter((_, position) => position !== Number(index));
    if (!options.length) return wx.showToast({ title: '每组至少保留一个选项', icon: 'none' });
    this.markDirty({ ['form.specConfig.' + key]: options, ...(key === 'size' ? { 'form.priceYuan': minimumYuan(options) } : {}) });
  },

  chooseImage(e) {
    if (!this.canEdit() || this.data.uploading) return;
    const slot = e.currentTarget.dataset.slot;
    if (slot !== 'main' && (slot !== 'detail' || this.data.form.detailImageUrls.length >= 2)) return;
    const picker = this._picker = {};
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sizeType: ['compressed'],
      success: result => {
        if (this._picker !== picker) return;
        this._picker = null;
        if (!this.canEdit()) return;
        const file = result.tempFiles && result.tempFiles[0];
        if (!file || file.size > 10 * 1024 * 1024 || !/\.(jpe?g|png|webp)$/i.test(file.tempFilePath)) {
          return wx.showToast({ title: '请选择 10MB 内的 JPG、PNG 或 WebP 图片', icon: 'none' });
        }
        return this.uploadImage(file.tempFilePath, slot);
      },
      fail: error => {
        if (this._picker !== picker) return;
        this._picker = null;
        if (!/cancel/i.test(error && error.errMsg)) wx.showToast({ title: '选择图片失败，请重试', icon: 'none' });
      }
    });
  },

  async uploadImage(filePath, slot) {
    if (!this.canEdit() || this.data.uploading) return;
    const sequence = this._sequence;
    this.setData({ uploading: true });
    try {
      // 选图期间权限可能发生变化，上传前再次确认。
      const capability = await staffService.getCapabilities();
      if (!this.canEdit() || sequence !== this._sequence) return;
      if (!capability.canUseStaffWorkbench || !['admin', 'super_admin'].includes(capability.role)) return this.revokeAndExit('运营工作台已不可用');
      const fileID = await storage.uploadImage(wx, 'product-images', filePath);
      if (!this.canEdit() || sequence !== this._sequence) return;
      if (slot === 'main') this.markDirty({ 'form.imageUrl': fileID });
      else this.markDirty({ 'form.detailImageUrls': [...this.data.form.detailImageUrls, fileID] });
    } catch (error) {
      if (!this._active || sequence !== this._sequence) return;
      if (staffService.isAccessError(error)) return this.revokeAndExit(error.message);
      const title = error.code === 'FILE_PATH_MISMATCH' ? error.message : '图片上传失败，请重试';
      wx.showToast({ title, icon: 'none' });
    } finally {
      if (this._active && sequence === this._sequence) this.setData({ uploading: false });
    }
  },

  onRemoveImage(e) {
    if (!this.canEdit() || this.data.uploading) return;
    const { slot, index } = e.currentTarget.dataset;
    if (slot === 'main') this.markDirty({ 'form.imageUrl': '' });
    else this.markDirty({ 'form.detailImageUrls': this.data.form.detailImageUrls.filter((_, i) => i !== Number(index)) });
  },

  async onSubmit() {
    if (!this.canEdit() || this.data.uploading) return;
    let product;
    try {
      product = toProduct(this.data.form);
    } catch (error) {
      const specTab = !!error.section;
      this.setData({ specTab, showExtras: specTab && !['size', 'filling', 'filling2'].includes(error.section) });
      if (wx.pageScrollTo) wx.pageScrollTo({ selector: specTab ? '.group-' + error.section : '.editor-page', duration: 100 });
      wx.showToast({ title: error.message, icon: 'none' });
      return;
    }
    this.setData({ submitting: true, submitError: '' });
    const sequence = this._sequence;
    try {
      const result = this.data.goodsId
        ? await catalog.update(this.data.goodsId, this.data.version, product)
        : await catalog.create(product);
      if (!this._active || sequence !== this._sequence) return;
      this.setData({ dirty: false, version: result.version, goodsId: result.goodsId, copyFrom: '' });
      if (wx.disableAlertBeforeUnload) wx.disableAlertBeforeUnload();
      wx.showToast({ title: '保存成功', icon: 'success' });
      this._backTimer = setTimeout(() => {
        if (!this._active || sequence !== this._sequence) return;
        wx.navigateBack({
          delta: 1,
          fail: () => {
            if (this._active && sequence === this._sequence) this.setData({ submitting: false });
          }
        });
      }, 500);
    } catch (error) {
      if (!this._active || sequence !== this._sequence) return;
      if (catalog.isAccessError(error)) return this.revokeAndExit(error.message);
      const message = error.message || '保存失败';
      this.setData({ submitting: false, submitError: message });
      wx.showToast({ title: message, icon: 'none' });
    }
  }
});

module.exports = require('./spec-form');
