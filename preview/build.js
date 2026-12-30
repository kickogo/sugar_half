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
const merchantPages = ['marketing-management','business-insights','product-management','product-edit','staff-workbench','store-decoration'];
function compilePage(name, merchant = false) {
  if (!customerPages.includes(name) && !(merchant && merchantPages.includes(name))) throw new Error('页面未登记 ' + name);
  const source = read('miniprogram/pages/' + name + '/' + name + '.wxml');
  const expanded = source.replace(/<include\s+src="\.\.\/\.\.\/templates\/([\w-]+\.wxml)"\s*\/>/g,
    (_, file) => read('miniprogram/templates/' + file));
  return compile(expanded);
}

function build({merchant = false,insights = false, desktop = false, shared = false, products = false, decoration = false, collection = false, memberCode = false, cart = false, goods = false, my = false, coupons = false, pairings = false} = {}) {
  const modules = new Map();
  // 仅打包已登记顾客页面的相对导入。微信启动脚本、云端 SDK 和后端均不进入预览。
  function include(id) {
    if (!/\.(js|wxs)$/.test(id)) id += '.js';
    if (modules.has(id)) return id;
    const sharedRule = id === 'backend/club/club-pricing.js' || id === 'backend/club/benefitService/collection-core.js';
    const merchantRule = merchant && id === 'backend/club/benefitService/insights-core.js';
    if (!sharedRule && !merchantRule && (!/^(miniprogram|preview)\//.test(id) || id.includes('..'))) throw new Error('预览禁止外部依赖 ' + id);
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
  if (merchant) {
    include('preview/mock/operations.js');
    include('preview/desktop/bridge.js');
    if (shared) include('preview/desktop/linked.js');
  }
  const selected = merchant ? [...customerPages,...merchantPages] : customerPages;
  const pages = selected.map(name => {
    const route = 'pages/' + name + '/' + name;
    if (!app.pages.includes(route)) throw new Error('页面未注册 ' + name);
    const file = 'miniprogram/' + route;
    const page = json(file + '.json');
    const title = page.navigationBarTitleText || app.window.navigationBarTitleText;
    const barColor = page.navigationBarBackgroundColor || app.window.navigationBarBackgroundColor;
    const whiteNav = (page.navigationBarTextStyle || app.window.navigationBarTextStyle) === 'white';
    const meta = JSON.stringify({ route, title, barColor, whiteNav, customNav: page.navigationStyle === 'custom', id: include(file), css: css(read(file + '.wxss')) });
    return JSON.stringify(name) + ':Object.assign(' + meta + ',{template:(' + compilePage(name,merchant) + ')})';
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
    customerEntry: collection ? 'collection' : memberCode ? 'member-code' : cart ? 'cart' : goods ? 'goods' : my ? 'my' : coupons ? 'scores' : 'index',
    pairings:merchant && desktop && pairings,
    merchant, decoration:merchant && decoration, products:merchant && products, shared:merchant && shared, desktop:merchant && desktop, insights:merchant && insights, images, tabs: app.tabBar.list, tabBackground: app.tabBar.backgroundColor, tabColor: app.tabBar.color, selectedColor: app.tabBar.selectedColor,
    css: css(read('miniprogram/app.wxss')),
    goods: require('./demo-goods'), scores: CATALOG.map(row => ({ ...row, status: 1, stock: 100 })), offers: OFFERS
  };
  const factories = [...modules].map(([id, body]) => JSON.stringify(id) + ':' + body);
  const script = ('(function(){\nconst factories={' + factories.join(',\n') + '};\nconst pages={' + pages.join(',\n')
    + '};\nconst assets=' + JSON.stringify(assets) + ';\n' + read('preview/runtime.js') + '\n})();')
    .replace(/<\/script/gi, '<\\/script');
  new Script(script, { filename: 'Tosweet.html' });
  const digest = createHash('sha256').update(script).digest('base64');
  const shell = read('preview/shell.html');
  return (merchant && shared ? shell.replace("connect-src 'none'", "connect-src 'self'") : shell)
    .replace('__SCRIPT_HASH__', digest)
    .replace('/*SHELL_CSS*/', () => read('preview/shell.css') + (merchant ?
      ['main','editor','import','decor'].map(name => read('preview/desktop/'+name+'.css')).join('\n') : ''))
    .replace('/*APP_JS*/', () => script);
}

if (require.main === module) {
  const merchant = process.argv.includes('--merchant');
  const file = path.join(__dirname, merchant ? 'dist/Tosweet-Merchant.html' : 'dist/Tosweet.html');
  const result = build({merchant});
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, result, 'utf8');
  console.log('双击打开 ' + file);
  if (!merchant) {
    const album = path.join(__dirname, 'dist/Tosweet-Collection.html');
    fs.writeFileSync(album,build({collection:true}),'utf8');
    const pass = path.join(__dirname, 'dist/Tosweet-Member-Code.html');
    fs.writeFileSync(pass, build({ memberCode: true }), 'utf8');
    console.log('双击打开 ' + pass);
    const cart = path.join(__dirname, 'dist/Tosweet-Cart-Page.html');
    fs.writeFileSync(cart, build({ cart: true }), 'utf8');
    console.log('双击打开 ' + cart);
    const order = path.join(__dirname, 'dist/Tosweet-Order-Layout.html');
    fs.writeFileSync(order, build({ goods: true }), 'utf8');
    console.log('双击打开 ' + order);
    for (const [name, options] of [['My', { my: true }], ['Coupons', { coupons: true }]]) {
      const page = path.join(__dirname, 'dist/Tosweet-' + name + '.html');
      fs.writeFileSync(page, build(options), 'utf8');
      console.log('双击打开 ' + page);
    }
  }
  if (merchant) {
    const dashboard = path.join(__dirname,'dist/Tosweet-Insights.html');
    fs.writeFileSync(dashboard,build({merchant,insights:true}),'utf8');
    console.log('双击打开 ' + dashboard);
    const admin = path.join(__dirname, 'dist/Tosweet-Admin.html');
    fs.writeFileSync(admin,build({merchant,desktop:true}),'utf8');
    console.log('双击打开 ' + admin);
    const pairings=path.join(__dirname,'dist/Tosweet-Pairings.html');
    fs.writeFileSync(pairings,build({merchant,desktop:true,pairings:true}),'utf8');
    console.log('双击打开 '+pairings);
    const products=path.join(__dirname,'dist/Tosweet-Products.html');
    fs.writeFileSync(products,build({merchant,products:true}),'utf8');
    console.log('双击打开 '+products);
    const decoration=path.join(__dirname,'dist/Tosweet-Decoration.html');
    fs.writeFileSync(decoration,build({merchant,decoration:true}),'utf8');
    console.log('双击打开 '+decoration);
  }
}
module.exports = { build, customerPages, compilePage };
