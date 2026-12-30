'use strict';

// 按线上只读快照和会员候选包组装，绝不改写两个来源或发布。
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const baseline = require('./build-postgres-functions');
const club = require('./build-club');
const root = path.resolve(__dirname, '../backend/catalog');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

function wrap(files, file, source) {
  files.set('base-' + file, files.get(file));
  files.set(file, source);
}

function assemble() {
  const initial = baseline.assemble();
  const orders = club.assemble().get('mp_orderService');
  const result = new Map();
  function candidate(name) {
    const id = 'mp_' + name;
    const files = new Map(name === 'orderService' ? orders : initial.get(id));
    files.set('layers.js', read('layers.js'));
    result.set(id, files);
    return files;
  }
  const admin = candidate('catalogAdminService');
  wrap(admin, 'core.js', read('admin-core.js'));
  admin.set('index.js', read('admin.js'));
  admin.set('changes.js', read('changes.js'));
  admin.set('pairing-admin.js', read('pairing-admin.js'));

  for (const name of ['getGoodsList', 'getRecommendGoods', 'getGoodsDetail']) {
    const files = candidate(name);
    const file = name === 'getGoodsDetail' ? 'catalog-core.js' : 'core.js';
    files.set('read.js', read('read.js'));
    wrap(files, file, "module.exports = require('./read').extend(require('./base-" + file + "'));\n");
  }

  const recommend = result.get('mp_getRecommendGoods');
  wrap(recommend, 'index.js', read('recommend.js'));
  recommend.set('collection-core.js', read('../club/benefitService/collection-core.js'));
  recommend.set('goods-spec.js', read('../../miniprogram/utils/goods-spec.js'));
  // 管理端、顾客端和本地演示共用相同的规则校验、分类及排序逻辑。
  for (const files of [admin, recommend]) {
    files.set('pairing-config.js', read('pairing-config.js'));
    files.set('catalog-categories.js', read('../../miniprogram/constants/catalog-categories.js'));
    files.set('cart-pairings.js', read('../../miniprogram/utils/cart-pairings.js')
      .replace("require('../constants/catalog-categories')", "require('./catalog-categories')"));
  }

  for (const name of ['syncCart', 'orderService']) {
    const files = candidate(name);
    const file = name === 'syncCart' ? 'core.js' : 'pricing.js';
    files.set('purchase.js', read('purchase.js'));
    wrap(files, file, "const base = require('./base-" + file + "');\n" +
      "module.exports = require('./purchase').extend(base, " +
      (name === 'syncCart' ? 'base.BusinessError' : "require('./core').BusinessError") + ");\n");
  }

  // 购物车读取的两个映射函数内嵌于已校验的旧入口，不单独导出。
  const cart = candidate('getCartList');
  const source = cart.get('index.js');
  const oldParser = 'function normalizeSpecConfig(config) {';
  const oldFormatter = 'function formatSpec(spec, fallbackText) {';
  const end = 'exports.main = async () => {';
  if ([oldParser, oldFormatter, end].some(marker => source.split(marker).length !== 2)) {
    throw new Error('购物车读取入口已变化，请核对规格映射');
  }
  cart.set('read.js', read('read.js'));
  cart.set('index.js', source.slice(0, source.indexOf(oldFormatter)).replace(oldParser,
    "const { formatSpec } = require('./layers');\n" +
    "const { normalizeSpecConfig } = require('./read').extend({ normalizeSpecConfig: baseConfig });\n\n" +
    'function baseConfig(config) {') + source.slice(source.indexOf(end)));

  for (const [id, files] of result) {
    if (!files.get('index.js').includes('cloud.protect(')) throw new Error(id + ' 未启用身份校验');
    baseline.checkImports(id, files);
    for (const [file, source] of files) {
      if (file.endsWith('.js')) new Script(source, { filename: id + '/' + file });
    }
  }
  return result;
}

if (require.main === module) {
  const bundles = assemble();
  console.log('商品管理及双层夹心候选包校验通过', bundles.size, '个函数');
  if (process.argv.includes('--write')) {
    const parent = path.resolve(root, '../postgres/build');
    fs.mkdirSync(parent, { recursive: true });
    const dir = fs.mkdtempSync(path.join(parent, 'catalog-'));
    for (const [id, files] of bundles) for (const [name, code] of files) {
      const file = path.join(dir, id, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, code, { flag: 'wx' });
    }
    console.log('仅写入本地目录', dir);
  }
}
module.exports = { assemble };
