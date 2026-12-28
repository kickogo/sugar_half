'use strict';

const crypto = require('crypto');
const core = require('./core');

function ok(data) { return { success: true, data }; }
function fail(code, errMsg) { return { success: false, code, errMsg }; }
function hash(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }

function createService({ db, getOpenId, now = () => Date.now(), resolveCloudFileIds = async () => [] }) {
  async function accessibleCloudFileIds(fileIds) {
    const resolved = await resolveCloudFileIds([...new Set(fileIds)]);
    return new Set(Array.isArray(resolved) ? resolved : []);
  }

  async function requireAccessibleCloudFile(fileId) {
    const accessible = await accessibleCloudFileIds([fileId]);
    if (!accessible.has(fileId)) {
      throw Object.assign(new Error('证照图片不存在或无法访问'), { code: 'INVALID_ARGUMENT' });
    }
  }

  async function adminActor() {
    const openid = getOpenId();
    if (!openid) throw Object.assign(new Error('无法识别当前用户'), { code: 'UNAUTHORIZED' });
    const records = await db.collection('roles').where({ _openid: openid }).limit(2).get();
    if (records.data.length !== 1 || !['admin', 'super_admin'].includes(records.data[0].role)) {
      throw Object.assign(new Error('仅管理员可执行此操作'), { code: 'FORBIDDEN' });
    }
    return openid;
  }

  async function audit(source, actor, action, resourceType, resourceId, createdAt, resultCode = 'SUCCESS') {
    const eventId = `content_${hash(`${actor}:${action}:${resourceId}:${createdAt}`).slice(0, 40)}`;
    await source.collection('audit_events').doc(eventId).set({ data: {
      actorHash: hash(actor), action, resourceType, resourceId, resultCode, createdAt
    } });
  }

  async function transaction(work) {
    const tx = await db.startTransaction();
    try { const value = await work(tx); await tx.commit(); return value; }
    catch (error) { await tx.rollback(); throw error; }
  }

  async function getPublicOverview() {
    const result = await db.collection('public_config').where({ published: true }).orderBy('version', 'desc').limit(1).get();
    const content = result.data[0] && result.data[0].content || {};
    let store = null;
    try { store = (await db.collection('store_configs').doc('primary').get()).data || null; }
    catch (error) { if (!error || error.message !== 'Document not found') throw error; }
    const customerServicePhone = core.phone(store && store.phone || content.customerServicePhone);
    const configuredHours = store && store.businessHours && `${store.businessHours.open}-${store.businessHours.close}`;
    const hoursSource = configuredHours || content.businessHours;
    const businessHours = typeof hoursSource === 'string' && hoursSource.trim()
      && Array.from(hoursSource.trim()).length <= 80 ? hoursSource.trim() : '';
    return { customerServicePhone, businessHours };
  }

  async function getPublishedNotice() {
    const result = await db.collection('notices').where({ status: 'PUBLISHED' })
      .orderBy('publishedAt', 'desc').orderBy('_id', 'desc').limit(20).get();
    for (const document of result.data) {
      try { return { notice: core.publicNotice(document) }; }
      catch (error) { continue; }
    }
    return { notice: null };
  }

  async function getPublishedLicenses() {
    const result = await db.collection('licenses').where({ status: 'PUBLISHED' })
      .orderBy('publishedAt', 'desc').orderBy('_id', 'desc').limit(100).get();
    const candidates = [];
    for (const document of result.data) {
      try { candidates.push(core.publicLicense(document)); }
      catch (error) { continue; }
    }
    const accessible = await accessibleCloudFileIds(candidates.map(item => item.imageFileId));
    return { licenses: candidates.filter(item => accessible.has(item.imageFileId)) };
  }

  async function getAdminContent() {
    await adminActor();
    const [drafts, published, licenses] = await Promise.all([
      db.collection('notices').where({ status: 'DRAFT' }).orderBy('updatedAt', 'desc').orderBy('_id', 'desc').limit(1).get(),
      db.collection('notices').where({ status: 'PUBLISHED' }).orderBy('publishedAt', 'desc').orderBy('_id', 'desc').limit(1).get(),
      db.collection('licenses').orderBy('updatedAt', 'desc').orderBy('_id', 'desc').limit(100).get()
    ]);
    return { noticeDraft: drafts.data[0] || null, publishedNotice: published.data[0] || null, licenses: licenses.data };
  }

  async function saveNoticeDraft(event) {
    const actor = await adminActor(); const input = core.noticeInput(event); const timestamp = now();
    if (input.noticeId) {
      return transaction(async tx => {
        const existing = (await tx.collection('notices').doc(input.noticeId).get()).data;
        if (!existing || existing.status !== 'DRAFT') throw Object.assign(new Error('仅草稿可编辑'), { code: 'STATE_CONFLICT' });
        await tx.collection('notices').doc(input.noticeId).update({ data: {
          title: input.title, version: input.version, sections: input.sections, updatedBy: actor, updatedAt: timestamp
        } });
        await audit(tx, actor, 'NOTICE_DRAFT_SAVE', 'notice', input.noticeId, timestamp);
        return { noticeId: input.noticeId };
      });
    }
    return transaction(async tx => {
      const added = await tx.collection('notices').add({ data: {
        title: input.title, version: input.version, sections: input.sections, status: 'DRAFT',
        createdBy: actor, updatedBy: actor, createdAt: timestamp, updatedAt: timestamp
      } });
      await audit(tx, actor, 'NOTICE_DRAFT_SAVE', 'notice', added._id, timestamp);
      return { noticeId: added._id };
    });
  }

  async function publishNotice(event) {
    const actor = await adminActor(); const noticeId = core.id(event.noticeId, 'noticeId'); const timestamp = now();
    return transaction(async tx => {
      const notice = (await tx.collection('notices').doc(noticeId).get()).data;
      if (!notice || notice.status !== 'DRAFT') throw Object.assign(new Error('须知状态已变化'), { code: 'STATE_CONFLICT' });
      core.publicNotice({ ...notice, publishedAt: timestamp });
      await tx.collection('notices').where({ status: 'PUBLISHED' }).update({ data: { status: 'ARCHIVED', updatedBy: actor, updatedAt: timestamp } });
      await tx.collection('notices').doc(noticeId).update({ data: {
        status: 'PUBLISHED', publishedBy: actor, publishedAt: timestamp, updatedBy: actor, updatedAt: timestamp
      } });
      await audit(tx, actor, 'NOTICE_PUBLISH', 'notice', noticeId, timestamp);
      return { noticeId };
    });
  }

  async function saveLicenseDraft(event) {
    const actor = await adminActor(); const input = core.licenseInput(event); const timestamp = now();
    await requireAccessibleCloudFile(input.imageFileId);
    const data = { subjectName: input.subjectName, licenseName: input.licenseName, imageFileId: input.imageFileId,
      status: 'DRAFT', updatedBy: actor, updatedAt: timestamp };
    if (input.licenseId) {
      return transaction(async tx => {
        const existing = (await tx.collection('licenses').doc(input.licenseId).get()).data;
        if (!existing || !['DRAFT', 'REJECTED'].includes(existing.status)) throw Object.assign(new Error('当前证照不可编辑'), { code: 'STATE_CONFLICT' });
        await tx.collection('licenses').doc(input.licenseId).update({ data });
        await audit(tx, actor, 'LICENSE_DRAFT_SAVE', 'license', input.licenseId, timestamp);
        return { licenseId: input.licenseId };
      });
    }
    return transaction(async tx => {
      const added = await tx.collection('licenses').add({ data: { ...data, createdBy: actor, createdAt: timestamp } });
      await audit(tx, actor, 'LICENSE_DRAFT_SAVE', 'license', added._id, timestamp);
      return { licenseId: added._id };
    });
  }

  async function publishLicense(event) {
    const actor = await adminActor(); const licenseId = core.id(event.licenseId, 'licenseId'); const timestamp = now();
    return transaction(async tx => {
      const license = (await tx.collection('licenses').doc(licenseId).get()).data;
      if (!license || !['DRAFT', 'PENDING', 'REJECTED'].includes(license.status)) throw Object.assign(new Error('证照状态已变化'), { code: 'STATE_CONFLICT' });
      core.publicLicense({ ...license, publishedAt: timestamp });
      await requireAccessibleCloudFile(license.imageFileId);
      await tx.collection('licenses').doc(licenseId).update({ data: {
        status: 'PUBLISHED', reviewRemark: '', reviewedBy: actor, reviewedAt: timestamp,
        publishedAt: timestamp, updatedBy: actor, updatedAt: timestamp
      } });
      await audit(tx, actor, 'LICENSE_PUBLISH', 'license', licenseId, timestamp);
      return { licenseId };
    });
  }

  async function rejectLicense(event) {
    const actor = await adminActor(); const licenseId = core.id(event.licenseId, 'licenseId');
    const reviewRemark = core.text(event.reviewRemark, 'reviewRemark', 200); const timestamp = now();
    return transaction(async tx => {
      const license = (await tx.collection('licenses').doc(licenseId).get()).data;
      if (!license || !['DRAFT', 'PENDING'].includes(license.status)) throw Object.assign(new Error('证照状态已变化'), { code: 'STATE_CONFLICT' });
      await tx.collection('licenses').doc(licenseId).update({ data: {
        status: 'REJECTED', reviewRemark, reviewedBy: actor, reviewedAt: timestamp, updatedBy: actor, updatedAt: timestamp
      } });
      await audit(tx, actor, 'LICENSE_REJECT', 'license', licenseId, timestamp);
      return { licenseId };
    });
  }

  const handlers = { getPublicOverview, getPublishedNotice, getPublishedLicenses, getAdminContent,
    saveNoticeDraft, saveLicenseDraft, publishNotice, publishLicense, rejectLicense };
  return async function handle(event = {}) {
    try {
      if (!handlers[event.action]) return fail('INVALID_ACTION', '不支持的操作');
      return ok(await handlers[event.action](event));
    } catch (error) {
      if (error && error.message === 'Document not found') return fail('NOT_FOUND', '内容不存在');
      return fail(error.code || 'INTERNAL_ERROR', error.code ? error.message : '服务暂时不可用');
    }
  };
}

module.exports = { createService };
