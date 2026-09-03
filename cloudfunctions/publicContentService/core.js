'use strict';

const NOTICE_STATUS = Object.freeze(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
const LICENSE_STATUS = Object.freeze(['DRAFT', 'PENDING', 'PUBLISHED', 'REJECTED']);

function text(value, field, max, required = true) {
  if (!required && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || value !== value.trim() || (required && !value)
    || Array.from(value).length > max) throw Object.assign(new Error(`${field} 无效`), { code: 'INVALID_ARGUMENT' });
  return value;
}

function id(value, field = 'id') { return text(value, field, 128); }

function sections(value) {
  if (!Array.isArray(value) || !value.length || value.length > 20) {
    throw Object.assign(new Error('须知正文无效'), { code: 'INVALID_ARGUMENT' });
  }
  let total = 0;
  return value.map((section, sectionIndex) => {
    if (!section || typeof section !== 'object' || Array.isArray(section)) {
      throw Object.assign(new Error('须知分节无效'), { code: 'INVALID_ARGUMENT' });
    }
    const title = text(section.title, `sections[${sectionIndex}].title`, 80, false);
    if (!Array.isArray(section.paragraphs) || !section.paragraphs.length || section.paragraphs.length > 30) {
      throw Object.assign(new Error('须知段落无效'), { code: 'INVALID_ARGUMENT' });
    }
    const paragraphs = section.paragraphs.map((paragraph, paragraphIndex) => {
      const result = text(paragraph, `sections[${sectionIndex}].paragraphs[${paragraphIndex}]`, 1000);
      total += Array.from(result).length;
      return result;
    });
    if (total > 20000) throw Object.assign(new Error('须知正文过长'), { code: 'INVALID_ARGUMENT' });
    return { title, paragraphs };
  });
}

function noticeInput(value) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    noticeId: input.noticeId ? id(input.noticeId, 'noticeId') : '',
    title: text(input.title, 'title', 100),
    version: text(input.version, 'version', 40),
    sections: sections(input.sections)
  };
}

function licenseInput(value) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const imageFileId = text(input.imageFileId, 'imageFileId', 1024);
  if (!/^cloud:\/\/[A-Za-z0-9._/@-]+$/.test(imageFileId)) {
    throw Object.assign(new Error('证照图片必须使用云存储文件 ID'), { code: 'INVALID_ARGUMENT' });
  }
  return {
    licenseId: input.licenseId ? id(input.licenseId, 'licenseId') : '',
    subjectName: text(input.subjectName, 'subjectName', 120),
    licenseName: text(input.licenseName, 'licenseName', 120),
    imageFileId
  };
}

function publicNotice(document) {
  return {
    noticeId: document._id,
    title: document.title,
    version: document.version,
    sections: sections(document.sections),
    publishedAt: document.publishedAt
  };
}

function publicLicense(document) {
  return {
    licenseId: document._id,
    subjectName: text(document.subjectName, 'subjectName', 120),
    licenseName: text(document.licenseName, 'licenseName', 120),
    imageFileId: licenseInput(document).imageFileId,
    publishedAt: document.publishedAt
  };
}

function phone(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  const compact = trimmed.replace(/[\s()]/g, '');
  return /^(?:(?:\+?86)?1[3-9]\d{9}|0\d{2,3}-?\d{7,8}|(?:400|800)-?\d{3}-?\d{4})$/.test(compact) ? compact : '';
}

module.exports = { LICENSE_STATUS, NOTICE_STATUS, id, licenseInput, noticeInput, phone, publicLicense, publicNotice, text };
