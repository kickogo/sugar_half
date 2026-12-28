'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { uploadImage, isLicenseFile } = require('../miniprogram/services/storage');
const policy = require('../backend/postgres/adapter/mini-cloud');
const { parseCloudFileId } = require('../backend/postgres/overrides/catalogAdminService/core');

function runtime(uploadFile) { return { cloud: { uploadFile } }; }

test('头像和商品图使用 PG 桶前缀，产生的文件地址通过部署快照的目录校验', async () => {
  for (const [folder, path, suffix] of [
    ['avatars', 'wxfile://tmp/no-extension', '.jpg'],
    ['avatars', 'wxfile://tmp/head.JPEG?v=1', '.jpeg'],
    ['product-images', 'tmp/main.PNG', '.png'],
    ['product-images', 'tmp/product.webp', '.webp']
  ]) {
    const client = runtime(({ cloudPath, filePath, success }) => {
      assert.equal(filePath, path);
      assert.ok(cloudPath.startsWith(policy.bucket + '/' + folder + '/'));
      assert.ok(cloudPath.endsWith(suffix));
      success({ fileID: 'cloud://' + policy.env + '.' + cloudPath });
    });
    const id = await uploadImage(client, folder, path);
    assert.equal(policy.ownsFile(id, folder), true);
    if (folder === 'product-images') assert.equal(parseCloudFileId(id, policy.env), id);
  }
});

test('不支持的扩展名、目录、空路径不发起上传', async () => {
  let calls = 0;
  const client = runtime(() => { calls++; throw new Error('unexpected'); });
  for (const [folder, file] of [
    ['content', 'a.jpg'], ['../avatars', 'a.jpg'], ['avatars', 'a.svg'],
    ['avatars', ''], ['avatars', null], ['product-images', 'no-extension']
  ]) {
    await assert.rejects(uploadImage(client, folder, file), /无效|请使用/);
  }
  assert.equal(calls, 0);
});

test('成功回调中的错误环境、桶、目录、文件名及缺失 ID 都阻止后续保存', async () => {
  for (const alter of [
    id => id.replace(policy.env, 'another'), id => id.replace(policy.bucket, 'another'),
    id => id.replace('/avatars/', '/content/'), id => id.replace(/[^/]+$/, 'unexpected.jpg'),
    () => undefined
  ]) {
    const client = runtime(({ cloudPath, success }) => {
      success({ fileID: alter('cloud://' + policy.env + '.' + cloudPath) });
    });
    await assert.rejects(uploadImage(client, 'avatars', 'head.jpg'), /存储路径/);
  }
});

test('证照只允许当前 PG 桶中部署快照可读的 content 图片，最长 1024 字符', () => {
  const root = 'cloud://' + policy.env + '.' + policy.bucket + '/';
  for (const path of [
    'content/id.jpg', 'content/2026-12/license_1.jpeg', 'content/doc/photo.png', 'content/doc.webp',
    'avatars/a.jpg', 'content/a.JPG', 'content/path.svg', 'content/../img.jpg', 'content/a%2Fb.png',
    'content/a.png?token=value', 'content//id.jpg', 'content/b.b.jpg'
  ]) {
    const id = root + path;
    assert.equal(isLicenseFile(id), policy.ownsFile(id, 'content'), path);
  }
  assert.equal(isLicenseFile(root + 'content/' + 'x'.repeat(1024) + '.jpg'), false);
  assert.equal(isLicenseFile(root.replace(policy.bucket, 'another') + 'content/id.png'), false);
  assert.equal(isLicenseFile(null), false);
});
