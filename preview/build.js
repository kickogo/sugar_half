'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Script } = require('node:vm');
const { compile } = require('./compile-wxml');
const { CATALOG, OFFERS } = require('../backend/club/benefitService/catalog');
const root = path.resolve(__dirname, '..');
const read = id => fs.readFileSync(path.join(root, id), 'utf8').replace(/\r\n/g, '\n');
const json = id => JSON.parse(read(id));
const customerPages = [
  'index', 'goods', 'gifts', 'stories', 'stores', 'member-center', 'scores', 'cart', 'my', 'member-code', 'collection', 'goods-detail', 'checkout', 'orders',
  'order-detail', 'addresses', 'address-edit', 'profile', 'account-settings',
  'order-notice', 'business-licenses'
];

function css(content) {
  return content.replace(/(-?[\d.]+)rpx\b/g, (_, n) => Number(n) / 7.5 + 'vw')
    .replace(/(?<![\w.-])image(?=[\s:{,])/g, 'img')
    .replace(/(?<![\w.-])page(?=[\s:{,])/g, 'body');
}

// 仅展开小程序 templates 目录里的静态共享片段。其他标签继续由编译器校验。
function compilePage(name) {
  if (!customerPages.includes(name)) throw new Error('页面未登记 ' + name);
  const source = read('miniprogram/pages/' + name + '/' + name + '.wxml');
  const expanded = source.replace(/<include\s+src="\.\.\/\.\.\/templates\/([\w-]+\.wxml)"\s*\/>/g,
    (_, file) => read('miniprogram/templates/' + file));
  return compile(expanded);
}

function build() {
  const modules = new Map();
  // 仅打包已登记顾客页面的相对导入。微信启动脚本、云端 SDK 和后端均不进入预览。
  function include(id) {
    if (!/\.(js|wxs)$/.test(id)) id += '.js';
    if (modules.has(id)) return id;
    if (id !== 'backend/club/club-pricing.js' && (!/^(miniprogram|preview)\//.test(id) || id.includes('..'))) throw new Error('预览禁止外部依赖 ' + id);
    modules.set(id, '');
    const source = read(id).replace(/\brequire\(['"]([^'"]+)['"]\)/g, (_, request) => {
      if (!request.startsWith('.')) throw new Error('不支持的依赖 ' + request);
      return 'require(' + JSON.stringify(include(path.posix.join(path.posix.dirname(id), request))) + ')';
    });
    // 预览只需调用封装的函数名和参数，不需要目标云环境标识。
    const body = id === 'miniprogram/services/cloud.js'
      ? source.replace(/^const ENV_ID = '[^']*';/m, "const ENV_ID = 'local-preview';")
      : source;
    modules.set(id, 'function(module,exports,require,Page,wx){\n' + body + '\n}');
    return id;
  }
  const app = json('miniprogram/app.json');
  const pages = customerPages.map(name => {
    const route = 'pages/' + name + '/' + name;
    if (!app.pages.includes(route)) throw new Error('页面未注册 ' + name);
    const file = 'miniprogram/' + route;
    const page = json(file + '.json');
    const title = page.navigationBarTitleText || app.window.navigationBarTitleText;
    const barColor = page.navigationBarBackgroundColor || app.window.navigationBarBackgroundColor;
    const whiteNav = (page.navigationBarTextStyle || app.window.navigationBarTextStyle) === 'white';
    const meta = JSON.stringify({ route, title, barColor, whiteNav, id: include(file), css: css(read(file + '.wxss')) });
    return JSON.stringify(name) + ':Object.assign(' + meta + ',{template:(' + compilePage(name) + ')})';
  });
  for (const id of ['preview/render.js', 'preview/mock/index.js', 'miniprogram/utils/product-image.wxs']) include(id);
  const images = {};
  const imageRoot = path.join(root, 'miniprogram/image');
  for (const file of fs.readdirSync(imageRoot, { recursive: true })) {
    if (!/\.(jpg|jpeg|png)$/i.test(file)) continue;
    const type = file.endsWith('.png') ? 'png' : 'jpeg';
    images['/image/' + file.split(path.sep).join('/')] =
      'data:image/' + type + ';base64,' + fs.readFileSync(path.join(imageRoot, file)).toString('base64');
  }
  const assets = {
    images, tabs: app.tabBar.list, tabColor: app.tabBar.color, selectedColor: app.tabBar.selectedColor,
    css: css(read('miniprogram/app.wxss')),
    goods: json('config/goods_data.json').goods, scores: CATALOG.map(row => ({ ...row, status: 1, stock: 100 })), offers: OFFERS
  };
  const factories = [...modules].map(([id, body]) => JSON.stringify(id) + ':' + body);
  const script = ('(function(){\nconst factories={' + factories.join(',\n') + '};\nconst pages={' + pages.join(',\n')
    + '};\nconst assets=' + JSON.stringify(assets) + ';\n' + read('preview/runtime.js') + '\n})();')
    .replace(/<\/script/gi, '<\\/script');
  new Script(script, { filename: 'Tosweet.html' });
  const digest = createHash('sha256').update(script).digest('base64');
  return read('preview/shell.html').replace('__SCRIPT_HASH__', digest)
    .replace('/*SHELL_CSS*/', () => read('preview/shell.css'))
    .replace('/*APP_JS*/', () => script);
}

if (require.main === module) {
  const file = path.join(__dirname, 'dist/Tosweet.html');
  const result = build();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, result, 'utf8');
  console.log('双击打开 ' + file);
}
module.exports = { build, customerPages, compilePage };
