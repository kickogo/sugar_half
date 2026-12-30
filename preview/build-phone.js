// Run from project root. Never deploy this offline build as a public release.
const fs = require('node:fs')
const path = require('node:path')
const { CATALOG, OFFERS } = require('../backend/club/benefitService/catalog')
fs.mkdirSync('tmp', { recursive: true })
const base = fs.mkdtempSync('tmp/phone-ui-')
const root = path.join(base, 'miniprogram')
const write = (file, body) => fs.writeFileSync(path.join(root, file), body)
const edit = (file, fn) => write(file, fn(fs.readFileSync(path.join(root, file), 'utf8')))
const config = require('../project.config.json')
delete config.cloudfunctionRoot
config.projectname = 'sugar-half-private-ui'
config.setting.uploadWithSourceMap = false
fs.writeFileSync(path.join(base,'project.config.json'),JSON.stringify(config))
fs.cpSync('miniprogram',root,{recursive:true})
fs.cpSync('preview/mock',path.join(root,'mock'),{recursive:true})
fs.copyFileSync('backend/club/club-pricing.js',path.join(root,'mock/club-pricing.js'))
fs.copyFileSync('preview/phone-cloud.js',path.join(root,'services/cloud.js'))
write('mock/seed.js','module.exports = '+JSON.stringify({
  goods: require('./demo-goods'),
  scores: CATALOG.map(row=>({...row,status:1,stock:100})), offers:OFFERS
}))
edit('mock/index.js',s=>s.replaceAll('structuredClone(', 'clone(')+'\nfunction clone(v){return JSON.parse(JSON.stringify(v))}\n')
fs.copyFileSync('backend/club/benefitService/insights-core.js',path.join(root,'mock/insights-core.js'))
fs.copyFileSync('backend/club/benefitService/collection-core.js',path.join(root,'mock/collection-core.js'))
edit('mock/insights.js',s=>s.replace('../../backend/club/benefitService/insights-core','./insights-core'))
for (const file of ['mock/shop.js','mock/catalog.js']) {
  edit(file,s=>s.replaceAll('../../miniprogram/utils','../utils'))
}
edit('mock/club.js',s=>s.replace('../../backend/club/club-pricing','./club-pricing')
  .replace('../../backend/club/benefitService/collection-core','./collection-core'))
edit('constants/storage-keys.js',s=>s.replace("'orderMode'","'offline.ui.orderMode'"))
edit('services/storage.js',s=>s.replace(/async function uploadImage[^]*?module.exports/, "async function uploadImage(){throw Error('体验版不上传文件')}\nmodule.exports"))
edit('services/cart.js',s=>s.replace(/  if \(!fileList.length[^]*?\n}/, "  return render(new Map());\n}"))
edit('services/payment.js',s=>s.replace(/function invokeRequestPayment[^]*?function isUserCancellation/, "function invokeRequestPayment(){throw Error('体验版禁止真实支付')}\nfunction isUserCancellation"))
for (const name of ['account','staff','public-content','address']) {
  edit('services/'+name+'.js',s=>s.replace(/!runtime \|\| !runtime.cloud[^\n]*?\) (?=\{|return)/g,'!runtime) '))
}
write('app.js',"App({globalData:{env:'offline'},onLaunch(){wx.showModal({title:'全功能界面体验',content:'商品、订单、会员及管理员均为模拟数据。不会扣款，不会保存到云端。请使用虚构资料。首页顶部可查看全部功能。',showCancel:false})}})")
const app = require('../miniprogram/app.json')
delete app.requiredPrivateInfos
// Manual address entry only. Even probing wx.chooseAddress triggers the platform check.
for (const name of ['address-edit','checkout']) {
  const page = 'pages/'+name+'/'+name
  edit(page+'.js',s=>s
    .replace(/  onImportAddress\(\) \{[^]*?(?=  validateForm\(\))/,'')
    .replace(/  chooseAddress\(\) \{[^]*?(?=  onAddressInput\()/,'')
    .replace(/    const choose(?:Address|Location)Available = [^]*?;\r?\n/g,'')
    .replace(/    choose(?:Address|Location)Available: true,?\r?\n/g,'')
    .replace(/, choose(?:Address|Location)Available/g,''))
  edit(page+'.wxml',s=>s
    .replace(/    <view class="import-panel"[^]*?(?=    <view class="form-card")/,'')
    .replace(/        <button class="import-address".*\r?\n/,'')
    .replace(' wx:if="{{!chooseAddressAvailable}}"',''))
}
write('sitemap.json',JSON.stringify({rules:[{action:'disallow',page:'*'}]}))
const titles = '首页 礼品卡与福利 品牌手记 门店 会员中心 点单 会员码 积分商城 购物车 我的 结算 地址簿 新增地址 订单中心 订单详情 运营工作台 会员营销 商品管理 新建商品 蛋糕图鉴 商品详情 门店设置 管理员管理 邀请兑换 点单须知 营业资质 内容管理 个人资料 账号设置 经营数据 门店装修'.split(' ')
if (titles.length !== app.pages.length) throw Error('Update menu')
const groups = [
  ['浏览与点单',[0,5,19,20,8,10,13,14,11,12]],
  ['会员与账户',[9,4,6,7,1,27,28]],
  ['品牌与门店',[2,3,24,25]],
  ['运营管理 · 会员营销可模拟操作',[15,29,17,30,18,16,21,26,22,23]]
]
const rows=groups.map(([name,indices])=>({name,links:indices.map(i=>{
  const route=app.pages[i]
  return {title:titles[i],url:'/'+route+(i===20?'?id=goods-1':''),tab:app.tabBar.list.some(t=>t.pagePath===route)}
})}))
app.pages.push('pages/tour/tour')
write('app.json',JSON.stringify(app))
fs.mkdirSync(path.join(root,'pages/tour'))
write('pages/tour/tour.json',JSON.stringify({navigationBarTitleText:'全部功能 · 离线体验'}))
write('pages/tour/tour.js', "const {callCloud}=require('../../services/cloud')\nPage({data:{groups:"+JSON.stringify(rows)+"},"+`
  async go(e){
    let {url,tab}=e.currentTarget.dataset
    if(tab) return wx.switchTab({url})
    if(url.includes('/checkout/')){
      const {result}=await callCloud(wx,'getCartList')
      const item=result.data[0]
      if(!item) return wx.showToast({title:'请先加购一件商品',icon:'none'})
      url+='?ids='+encodeURIComponent(item._id)
    }
    if(url.includes('/order-detail/')){
      const {result}=await callCloud(wx,'orderService',{action:'list'})
      const order=result.data.orders[0]
      if(!order) return wx.showToast({title:'请先模拟下单',icon:'none'})
      url+='?id='+encodeURIComponent(order._id)
    }
    wx.navigateTo({url})
  }
})`)
write('pages/tour/tour.wxml',`<view class="tour">
<view class="hint">共 31 个原项目页面。结算使用购物车第一件商品，订单详情显示最新的示例或模拟订单。退出进程后数据重置。请勿填写真实资料。</view>
<view wx:for="{{groups}}" wx:key="name"><view class="heading">{{item.name}}</view>
<view class="grid"><button wx:for="{{item.links}}" wx:key="url" data-url="{{item.url}}" data-tab="{{item.tab}}" bindtap="go">{{item.title}}　›</button></view></view></view>`)
write('pages/tour/tour.wxss',`.tour{padding:32rpx 32rpx 100rpx}.hint{font-size:26rpx;line-height:1.65;color:#795c51}.heading{font-size:34rpx;font-weight:bold;color:#761f26;margin:40rpx 0 20rpx}.grid{display:flex;flex-wrap:wrap;justify-content:space-between}.grid button{background:white;width:48%;font-size:28rpx;line-height:96rpx;border:1rpx solid #eaded2;margin:0 0 14rpx;border-radius:22rpx;color:#36241f}`)
for (const file of fs.readdirSync(root,{recursive:true})) {
  if(file.endsWith('.wxml')){
    edit(file,s=>s.replace(/open-type="(contact|share|chooseAvatar)"/g,'disabled="{{true}}"')
      .replace(/type="nickname"/g,'type="text"'))
  }
  if(file.endsWith('.js') && file.startsWith('pages')){
    edit(file,s=>s.replace(/wx\.(openLocation|makePhoneCall|scanCode|chooseMedia|openSetting|openPrivacyContract|setClipboardData|getSetting)\b/g,"require('../../mock/external')"))
  }
}
edit('utils/shop-contact.js',s=>s.replaceAll('wx.makePhoneCall',"require('../mock/external')"))
write('mock/external.js',"module.exports=function(options){wx.showToast({title:'体验版未连接微信服务',icon:'none'});if(options && options.fail) options.fail({errMsg:'demo:fail cancel'})}")
for(const name of ['index','my']) {
  const tour = '<navigator url="/pages/tour/tour" style="background:#761f26;color:white;text-align:center;font-size:27rpx;padding:24rpx 0">离线体验　·　查看全部 31 个页面　›</navigator>\n'
  // 首页已自绘导航，体验入口放在胶囊下方。
  edit('pages/'+name+'/'+name+'.wxml',s=>name==='index' ? s.replace('<view class="hero ',tour+'<view class="hero ') : tour+s)
}
for(const file of fs.readdirSync(root,{recursive:true}).filter(f=>/\.(js|wxml|json|wxss)$/.test(f))){
  const src=fs.readFileSync(path.join(root,file),'utf8')
  if(/wx\.(?:makePhoneCall|chooseLocation|openLocation|scanCode|chooseMedia|setClipboardData|getSetting)\b|chooseAddress|onImportAddress|\.cloud\b|\.requestPayment\s*\(|\.request\s*\(|\.uploadFile\s*\(|to-sweet-lmz01|https?:\/\//.test(src.replaceAll('http://www.w3.org/2000/svg',''))) throw Error('Check isolation: '+file)
  if(file.endsWith('.js')) new Function(src)
}
console.log(path.resolve(base))
