'use strict';

const storage = require('../../services/storage');
const service = require('../../services/public-content');
const staff = require('../../services/staff');
const { settingsPage } = require('../../utils/ops-settings-page');

const STATUS = { DRAFT: '草稿', PENDING: '待审核', PUBLISHED: '已发布', REJECTED: '已驳回' };

function noticeView(draft = {}) {
  const sections = draft.sections || [];
  return {
    noticeId: draft._id || '', noticeTitle: draft.title || '', noticeVersion: draft.version || '',
    noticeDirty: false,
    noticeSections: sections.length
      ? sections.map(section => ({ title: section.title || '', body: section.paragraphs.join('\n') }))
      : [{ title: '', body: '' }]
  };
}

function licenseView(item) {
  const { _id, subjectName, licenseName, imageFileId, status } = item;
  return {
    _id, subjectName, licenseName, imageFileId, status, statusLabel: STATUS[status] || '状态未知',
    reviewRemark: status === 'REJECTED' ? item.reviewRemark || '' : '',
    editable: ['DRAFT', 'REJECTED'].includes(status),
    publishable: ['DRAFT', 'PENDING', 'REJECTED'].includes(status),
    rejectable: ['DRAFT', 'PENDING'].includes(status)
  };
}

function licenseEditor(item = {}) {
  return {
    licenseId: item._id || '', subjectName: item.subjectName || '',
    licenseName: item.licenseName || '', imageFileId: item.imageFileId || '', licenseDirty: false
  };
}

function notify(title) { wx.showToast({ title, icon: 'none' }); }

function checkResult(id, expected) {
  if (!id || (expected && expected !== id)) throw new Error('提交结果不明，请重新进入核实');
}

Page({
  ...settingsPage({
    initial: () => ({ ...noticeView(), ...licenseEditor(), publishedNotice: null, licenses: [] }),
    getCapabilities: staff.getCapabilities,
    async read() {
      const { noticeDraft, publishedNotice, licenses } = await service.admin();
      return {
        ...noticeView(noticeDraft || {}),
        publishedNotice: publishedNotice ? { version: publishedNotice.version } : null,
        licenses: licenses.map(licenseView)
      };
    }
  }),

  field(event) {
    if (!this.canEdit()) return;
    const { field } = event.currentTarget.dataset;
    const value = event.detail.value;
    if (this.data[field] === value) return;
    if (['noticeTitle', 'noticeVersion'].includes(field)) this.setData({ [field]: value, noticeDirty: true });
    if (['subjectName', 'licenseName', 'imageFileId'].includes(field)) this.setData({ [field]: value, licenseDirty: true });
  },

  sectionField(event) {
    if (!this.canEdit()) return;
    const { index, field } = event.currentTarget.dataset;
    const section = this.data.noticeSections[index];
    if (!section || !['title', 'body'].includes(field) || section[field] === event.detail.value) return;
    this.setData({ [`noticeSections[${index}].${field}`]: event.detail.value, noticeDirty: true });
  },

  addSection() {
    if (!this.canEdit() || this.data.noticeSections.length >= 20) return;
    this.setData({ noticeSections: this.data.noticeSections.concat({ title: '', body: '' }), noticeDirty: true });
  },

  removeSection(event) {
    const sections = this.data.noticeSections;
    const index = Number(event.currentTarget.dataset.index);
    if (!this.canEdit() || sections.length <= 1 || !sections[index]) return;
    this.setData({ noticeSections: sections.filter((_, i) => i !== index), noticeDirty: true });
  },

  saveNotice() {
    if (!this.canEdit()) return;
    const title = this.data.noticeTitle.trim();
    const version = this.data.noticeVersion.trim();
    if (!title || !version) return notify('请填写标题和版本号');
    const sections = this.data.noticeSections.map(item => ({
      title: item.title.trim(), paragraphs: item.body.split('\n').map(value => value.trim()).filter(Boolean)
    }));
    if (sections.some(item => !item.paragraphs.length)) return notify('每节至少填写一段正文');
    const noticeId = this.data.noticeId || undefined;
    return this.submit({
      message: '草稿已保存',
      write: async () => {
        const result = await service.saveNotice({ noticeId, title, version, sections });
        checkResult(result.noticeId, noticeId);
        return noticeView({ _id: result.noticeId, title, version, sections });
      }
    });
  },

  publishNotice() {
    if (!this.canEdit()) return;
    const { noticeId, noticeTitle, noticeVersion, noticeSections, noticeDirty } = this.data;
    if (!noticeId || noticeDirty) return notify('请先保存最新草稿');
    return this.submit({
      confirmation: {
        title: '确认发布下单须知？', confirmText: '确认发布',
        content: `${noticeTitle}（${noticeVersion}）将替换当前公示内容。`
      },
      verify: async () => {
        const { noticeDraft } = await service.admin();
        const latest = noticeView(noticeDraft || {});
        if (latest.noticeId !== noticeId || latest.noticeTitle !== noticeTitle || latest.noticeVersion !== noticeVersion
          || JSON.stringify(latest.noticeSections) !== JSON.stringify(noticeSections)) {
          throw new Error('草稿已变化，请重新进入核实');
        }
      },
      write: async () => {
        const result = await service.publishNotice(noticeId);
        checkResult(result.noticeId, noticeId);
        return { ...noticeView(), publishedNotice: { version: noticeVersion } };
      },
      message: '须知已发布'
    });
  },

  editLicense(event) {
    if (!this.canEdit()) return;
    if (this.data.licenseDirty) return notify('请先保存或取消证照编辑');
    const item = this.data.licenses.find(value => value._id === event.currentTarget.dataset.id);
    if (!item || !item.editable) return;
    this.setData(licenseEditor(item));
    if (wx.pageScrollTo) wx.pageScrollTo({ selector: '#license-editor', duration: 200 });
  },

  newLicense() {
    if (!this.canEdit()) return;
    if (!this.data.licenseDirty) return this.setData(licenseEditor());
    return this.submit({
      confirmation: { title: '放弃证照修改？', content: '还未保存的证照修改将丢失。', confirmText: '放弃修改' },
      write: () => licenseEditor(), message: '已取消编辑'
    });
  },

  saveLicense() {
    if (!this.canEdit()) return;
    const licenseId = this.data.licenseId || undefined;
    const subjectName = this.data.subjectName.trim();
    const licenseName = this.data.licenseName.trim();
    const imageFileId = this.data.imageFileId.trim();
    if (!subjectName || !licenseName) return notify('请填写主体和证照名称');
    if (!storage.isLicenseFile(imageFileId)) return notify('请使用本环境 content 目录的证照图片');
    const licenses = this.data.licenses;
    return this.submit({
      message: '证照草稿已保存',
      write: async () => {
        const result = await service.saveLicense({ licenseId, subjectName, licenseName, imageFileId });
        checkResult(result.licenseId, licenseId);
        const draft = licenseView({ _id: result.licenseId, subjectName, licenseName, imageFileId, status: 'DRAFT' });
        return { ...licenseEditor(), licenses: [draft, ...licenses.filter(item => item._id !== draft._id)] };
      }
    });
  },

  publishLicense(event) { return this.reviewLicense(event.currentTarget.dataset.id, false); },
  rejectLicense(event) { return this.reviewLicense(event.currentTarget.dataset.id, true); },

  reviewLicense(id, reject) {
    if (!this.canEdit()) return;
    const { licenses, licenseId, licenseDirty } = this.data;
    const item = licenses.find(value => value._id === id);
    if (!item || !(reject ? item.rejectable : item.publishable)) return;
    if (!reject && !storage.isLicenseFile(item.imageFileId)) return notify('证照图片路径无效，请先修改');
    if (id === licenseId && licenseDirty) return notify('请先保存或取消证照编辑');
    return this.submit({
      confirmation: reject
        ? { title: '驳回' + item.licenseName, editable: true, placeholderText: '填写驳回原因（最多 200 字）', confirmText: '确认驳回' }
        : { title: '确认发布经营证照？', content: item.subjectName + '\n' + item.licenseName, confirmText: '确认发布' },
      verify: async () => {
        const latest = (await service.admin()).licenses.find(entry => entry._id === id);
        if (!latest || ['subjectName', 'licenseName', 'imageFileId', 'status'].some(key => latest[key] !== item[key])) {
          throw new Error('证照已变化，请重新进入核实');
        }
      },
      write: async ({ content }) => {
        const remark = reject ? (content || '').trim() : '';
        if (reject && (!remark || Array.from(remark).length > 200)) throw new Error('请填写 1 至 200 字的驳回原因');
        const result = reject ? await service.rejectLicense(id, remark) : await service.publishLicense(id);
        checkResult(result.licenseId, id);
        const updated = licenseView({ ...item, status: reject ? 'REJECTED' : 'PUBLISHED', reviewRemark: remark });
        return {
          ...(id === licenseId ? licenseEditor() : {}),
          licenses: licenses.map(value => value._id === id ? updated : value)
        };
      },
      message: reject ? '证照已驳回' : '证照已发布'
    });
  }
});
