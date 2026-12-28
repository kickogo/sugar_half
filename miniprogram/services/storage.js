'use strict';

const { ENV_ID } = require('./cloud');

const BUCKET = 'sugar-half-mp';
const PREFIX = 'cloud://' + ENV_ID + '.' + BUCKET + '/';

function isLicenseFile(fileID) {
  const prefix = PREFIX + 'content/';
  return typeof fileID === 'string' && fileID.length <= 1024 && fileID.startsWith(prefix)
    && /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/.test(fileID.slice(prefix.length));
}

// PG 上传路径以桶名开头，返回的云文件 ID 则把桶名放在环境 ID 后。
async function uploadImage(client, folder, filePath) {
  if (folder !== 'avatars' && folder !== 'product-images') throw new Error('图片目录无效');
  const filename = typeof filePath === 'string' && filePath.split(/[?#]/)[0].split('/').pop();
  if (!filename) throw new Error('图片路径无效');
  // 微信临时头像路径可能没有扩展名，沿用默认 JPG。
  const ext = filename.includes('.') ? filename.split('.').pop().toLowerCase() : (folder === 'avatars' ? 'jpg' : '');
  if (!/^(jpe?g|png|webp)$/.test(ext)) throw new Error('请使用 JPG、PNG 或 WebP 图片');
  const date = folder === 'product-images' ? new Date().toISOString().slice(0, 10) + '/' : '';
  const key = folder + '/' + date + Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + ext;
  const result = await new Promise((resolve, reject) => {
    client.cloud.uploadFile({
      cloudPath: BUCKET + '/' + key, filePath,
      success: resolve,
      fail: () => reject(new Error('图片上传失败，请重试'))
    });
  });
  if (!result || result.fileID !== PREFIX + key) {
    const error = new Error('图片存储路径与预期不符');
    error.code = 'FILE_PATH_MISMATCH';
    throw error;
  }
  return result.fileID;
}

module.exports = { uploadImage, isLicenseFile };
