'use strict';
const service = require('../../services/public-content');

function editorSections(sections) {
  const source = Array.isArray(sections) && sections.length ? sections : [{ title: '', paragraphs: [''] }];
  return source.map(item => ({ title: item.title || '', body: Array.isArray(item.paragraphs) ? item.paragraphs.join('\n') : '' }));
}

Page({
  data: {
    state: 'loading', error: '', submitting: false, noticeId: '', noticeTitle: '', noticeVersion: '',
    noticeSections: editorSections(), publishedNotice: null, licenses: [],
    licenseId: '', subjectName: '', licenseName: '', imageFileId: '', reviewRemark: ''
  },
  onLoad() { this.load(); },
  load() {
    this.setData({ state: 'loading', error: '' });
    return service.admin().then(data => {
      const draft = data.noticeDraft;
      this.setData({
        state: 'ready', noticeId: draft && draft._id || '', noticeTitle: draft && draft.title || '',
        noticeVersion: draft && draft.version || '', noticeSections: editorSections(draft && draft.sections),
        publishedNotice: data.publishedNotice || null, licenses: Array.isArray(data.licenses) ? data.licenses : []
      });
    }).catch(error => this.setData({ state: 'error', error: error.message }));
  },
  onRetry() { this.load(); },
  field(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },
  sectionField(event) { this.setData({ [`noticeSections[${event.currentTarget.dataset.index}].${event.currentTarget.dataset.field}`]: event.detail.value }); },
  addSection() { this.setData({ noticeSections: this.data.noticeSections.concat({ title: '', body: '' }) }); },
  removeSection(event) {
    if (this.data.noticeSections.length === 1) return;
    const sections = this.data.noticeSections.slice(); sections.splice(event.currentTarget.dataset.index, 1);
    this.setData({ noticeSections: sections });
  },
  run(promiseFactory, message) {
    if (this.data.submitting) return;
    this.setData({ submitting: true });
    Promise.resolve().then(promiseFactory).then(() => { wx.showToast({ title: message, icon: 'success' }); return this.load(); })
      .then(() => this.setData({ submitting: false }), error => {
        wx.showToast({ title: error.message, icon: 'none' }); this.setData({ submitting: false });
      });
  },
  saveNotice() {
    const sections = this.data.noticeSections.map(item => ({ title: item.title.trim(), paragraphs: item.body.split('\n').map(value => value.trim()).filter(Boolean) }));
    this.run(() => service.saveNotice({ noticeId: this.data.noticeId || undefined, title: this.data.noticeTitle.trim(), version: this.data.noticeVersion.trim(), sections }), '草稿已保存');
  },
  publishNotice() {
    if (!this.data.noticeId) return wx.showToast({ title: '请先保存草稿', icon: 'none' });
    this.run(() => service.publishNotice(this.data.noticeId), '须知已发布');
  },
  editLicense(event) {
    const item = this.data.licenses.find(value => value._id === event.currentTarget.dataset.id);
    if (!item) return;
    this.setData({ licenseId: item._id, subjectName: item.subjectName, licenseName: item.licenseName,
      imageFileId: item.imageFileId, reviewRemark: item.reviewRemark || '' });
  },
  newLicense() { this.setData({ licenseId: '', subjectName: '', licenseName: '', imageFileId: '', reviewRemark: '' }); },
  saveLicense() {
    this.run(() => service.saveLicense({ licenseId: this.data.licenseId || undefined, subjectName: this.data.subjectName.trim(),
      licenseName: this.data.licenseName.trim(), imageFileId: this.data.imageFileId.trim() }), '证照草稿已保存');
  },
  publishLicense(event) { this.run(() => service.publishLicense(event.currentTarget.dataset.id), '证照已发布'); },
  rejectLicense(event) {
    const remark = this.data.reviewRemark.trim();
    if (!remark) return wx.showToast({ title: '请填写驳回原因', icon: 'none' });
    this.run(() => service.rejectLicense(event.currentTarget.dataset.id, remark), '证照已驳回');
  }
});
