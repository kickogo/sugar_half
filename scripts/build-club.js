'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {Script} = require('node:vm');
const baseline = require('./build-postgres-functions');

const root = path.resolve(__dirname,'../backend/club');
function assemble() {
  const original = baseline.assemble();
  const result = new Map();
  for (const name of ['orderService','benefitService','getUserInfo']) {
    const id = 'mp_' + name;
    const files = new Map(original.get(id));
    const dir = path.join(root,name);
    for (const file of fs.readdirSync(dir,{recursive:true})) {
      if (!file.endsWith('.js')) continue;
      files.set(file.split(path.sep).join('/'), fs.readFileSync(path.join(dir,file),'utf8'));
    }
    for (const shared of ['club-common.js','club-pricing.js']) files.set(shared,fs.readFileSync(path.join(root,shared),'utf8'));
    if (!files.get('index.js').includes('cloud.protect(')) throw new Error(id + ' 未启用身份校验');
    baseline.checkImports(id, files);
    for (const [file,code] of files) if (file.endsWith('.js')) new Script(code,{filename:id + '/' + file});
    result.set(id, files);
  }
  return result;
}

if (require.main === module) {
  const candidates = assemble();
  console.log('本地候选包检查通过', [...candidates.keys()].join('、'));
  if (process.argv.includes('--write')) {
    const parent = path.join(root,'../postgres/build');
    fs.mkdirSync(parent,{recursive:true});
    const dir = fs.mkdtempSync(path.join(parent,'club-'));
    for (const [id, files] of candidates) for (const [name,code] of files) {
      const file = path.join(dir,id,name);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,code,{flag:'wx'});
    }
    console.log('仅写入本地目录', dir);
  }
}
module.exports = { assemble };
