'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { planMigration } = require('./goods-migration-core');

const apply = process.argv.includes('--apply');
const inputArg = process.argv.find(arg => arg.endsWith('.json'));
const inputPath = path.resolve(inputArg || 'config/goods_data.json');
const parsed = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const goods = Array.isArray(parsed) ? parsed : parsed.goods;
const plan = planMigration(goods);

console.log(JSON.stringify({
  mode: apply ? 'apply' : 'dry-run',
  scanned: plan.scanned,
  updateCount: plan.updateCount,
  errorCount: plan.errorCount,
  errors: plan.errors
}, null, 2));

if (apply) {
  if (plan.errors.length) throw new Error('存在异常商品，未写入文件');
  plan.updates.forEach(({ index, patch }) => Object.assign(goods[index], patch));
  fs.writeFileSync(inputPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
}
