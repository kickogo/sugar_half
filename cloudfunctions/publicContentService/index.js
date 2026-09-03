'use strict';

const cloud = require('wx-server-sdk');
const { createService } = require('./service');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
async function resolveCloudFileIds(fileIds) {
  const accessible = [];
  for (let offset = 0; offset < fileIds.length; offset += 50) {
    const result = await cloud.getTempFileURL({ fileList: fileIds.slice(offset, offset + 50) });
    const rows = result && Array.isArray(result.fileList) ? result.fileList : [];
    rows.forEach(row => {
      if (row && row.status === 0 && typeof row.fileID === 'string' && typeof row.tempFileURL === 'string' && row.tempFileURL) {
        accessible.push(row.fileID);
      }
    });
  }
  return accessible;
}

const handle = createService({ db, getOpenId: () => cloud.getWXContext().OPENID, resolveCloudFileIds });

exports.main = async event => handle(event || {});
