'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'backend/account/candidate');
const output = path.join(root, 'backend/account/build/profile-v2/mp_accountService');
const names = ['core.js', 'index.js', 'package.json'];

function check() {
  for (const name of ['core.js', 'index.js']) new Script(fs.readFileSync(path.join(source, name), 'utf8'), { filename: name });
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
  if (manifest.main !== 'index.js' || !manifest.dependencies?.['wx-server-sdk']) throw new Error('account candidate package contract failed');
  for (const file of names) if (!fs.statSync(path.join(source, file)).isFile()) throw new Error('missing account candidate file ' + file);
  console.log('账号 profile-v2 候选包检查通过，现有 PG 服务快照保持不变');
}

function build() {
  check();
  fs.mkdirSync(output, { recursive: true });
  for (const file of names) fs.writeFileSync(path.join(output, file), fs.readFileSync(path.join(source, file)), { flag: 'w' });
  console.log('已生成本地审查包 ' + path.relative(root, output));
}

if (require.main === module) {
  if (process.argv.includes('--write')) build();
  else check();
}

module.exports = { build, check };
