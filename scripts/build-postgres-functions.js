'use strict';

// 离线还原小程序的云端源码。只读取清单中的文件，不加载配置、安装依赖或部署。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isBuiltin } = require('node:module');

const root = path.resolve(__dirname, '../backend/postgres');
const baseline = require('../backend/postgres/baseline.json');
const legacy = path.resolve(__dirname, '../cloudfunctions');
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

function verify(name, source, expected) {
  const digest = createHash('sha256').update(source).digest('hex');
  if (digest !== expected) throw new Error('源码与线上基线不一致，请先核对 ' + name);
}

function sourceFor(name, file) {
  const logicalName = name.slice(3);
  if (file === 'package.json') {
    return JSON.stringify({
      name: name.toLowerCase(), version: '1.0.0', main: 'index.js',
      dependencies: { 'wx-server-sdk': baseline.sdk }
    }, null, 2);
  }
  const override = path.join(root, 'overrides', logicalName, file);
  if (fs.existsSync(override)) return read(override);
  if (file.startsWith('mini-')) return read(path.join(root, 'adapter', file));

  const source = read(path.join(legacy, logicalName, file));
  if (file !== 'index.js') return source;
  const entry = source.replace("require('wx-server-sdk')", "require('./mini-sdk')");
  return entry + '\nexports.main = cloud.protect(exports.main);\n';
}

function checkImports(name, files) {
  const { dependencies } = JSON.parse(files.get('package.json'));
  for (const [file, source] of files) {
    if (!file.endsWith('.js')) continue;
    for (const [, request] of source.matchAll(/\brequire\(['"]([^'"]+)['"]\)/g)) {
      if (isBuiltin(request) || Object.hasOwn(dependencies, request)) continue;
      const target = path.posix.join(path.posix.dirname(file), request);
      if (request.startsWith('.') && [target, target + '.js', target + '/index.js'].some(p => files.has(p))) continue;
      throw new Error(name + '/' + file + ' 缺少依赖 ' + request);
    }
  }
}

function assemble() {
  const bundles = new Map();
  for (const [file, digest] of Object.entries(baseline.sql)) {
    if (!/^[a-z_]+\.[a-z0-9_]+\.sql$/.test(file)) throw new Error('无效 SQL 文件名');
    verify(file, read(path.join(root, 'sql', file)), digest);
  }
  for (const [name, record] of Object.entries(baseline.functions)) {
    if (!/^mp_[a-zA-Z]+$/.test(name)) throw new Error('无效函数名');
    const files = new Map();
    for (const [file, digest] of Object.entries(record.files)) {
      if (!/^(?:package\.json|(?:[\w-]+\/)*[\w-]+\.js)$/.test(file)) throw new Error('无效源文件名');
      const source = sourceFor(name, file);
      verify(name + '/' + file, source, digest);
      files.set(file, source);
    }
    checkImports(name, files);
    bundles.set(name, files);
  }
  return bundles;
}

function writeBundles(bundles) {
  // 先在内存完成全部核对，再写入新目录，保留之前的构建。
  const parent = path.join(root, 'build');
  fs.mkdirSync(parent, { recursive: true });
  const dest = fs.mkdtempSync(path.join(parent, 'mp-'));
  for (const [name, files] of bundles) {
    for (const [file, source] of files) {
      const target = path.join(dest, name, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, source, { flag: 'wx' });
    }
  }
  return dest;
}

if (require.main === module) {
  const bundles = assemble();
  const count = [...bundles.values()].reduce((sum, files) => sum + files.size, 0);
  console.log('已核对 %d 个函数、%d 份源码及清单、%d 个 SQL 定义', bundles.size, count, Object.keys(baseline.sql).length);
  if (process.argv.includes('--write')) console.log('已生成本地目录 ' + writeBundles(bundles));
}

module.exports = { assemble, checkImports, verify };
