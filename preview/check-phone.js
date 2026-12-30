const assert = require('node:assert/strict')
const path = require('node:path')
const root = path.resolve(process.argv[2], 'miniprogram')
const app = require(path.join(root,'app.json'))
assert.equal(app.pages.length,32)
let page
let target
global.Page = p => { page = p }
global.wx = { navigateTo:({url})=>{target=url}, switchTab:({url})=>{target=url} }
for(const route of app.pages){
  page = null
  require(path.join(root,route+'.js'))
  assert.ok(page,route)
}
const {callCloud} = require(path.join(root,'services/cloud.js'))
async function api(name,action,params={}) {
  const {result} = await callCloud(wx,name,{...params,action})
  assert.equal(result.success,true,JSON.stringify([name,action,result.errMsg]))
  return result.data
}
async function run(){
  const links=page.data.groups.flatMap(g=>g.links)
  const routes=new Set(links.map(x=>x.url.split('?')[0]))
  assert.equal(routes.size,app.pages.length-1)
  assert.ok(links.some(link=>link.title==='门店装修' && link.url==='/pages/store-decoration/store-decoration'))
  for(const link of links){
    target=''
    await page.go({currentTarget:{dataset:link}})
    assert.ok(app.pages.includes(target.slice(1).split('?')[0]),link.title)
  }
  console.log(routes.size+' routes OK')
  const staff = require(path.join(root,'services/staff'))
  assert.equal((await staff.getCapabilities()).role,'super_admin')
  assert.equal((await api('catalogAdminService','list')).items.length,8)
  await api('storeConfigService','getAdmin')
  await api('publicContentService','getAdminContent')
  await api('adminRoleService','listAdmins')
  const blocked=await callCloud(wx,'storeConfigService',{action:'update'})
  assert.equal(blocked.result.success,false)
  const cart=await api('getCartList')
  const order=(action,p)=>api('orderService',action,p)
  const options={cartItemIds:[cart[0]._id],fulfillmentType:'STORE_PICKUP',scheduleSlot:(await order('getConfig')).slots[0],club:{benefitId:'',useBalance:false}}
  const quote=await order('club.quote',options)
  options.club.expectedTotalCents=quote.totalPriceCents
  const {order:{_id:orderId}}=await order('create',{...options,requestId:'preview-1'})
  assert.equal((await order('payment.create',{orderId})).state,'CONFIRMED')
  assert.equal((await staff.getOrderDetail({orderId})).status,'PAID')
  assert.ok((await staff.listOrders()).orders.some(o=>o._id===orderId))
  const insights=await api('benefitService','ops.insights',{days:7})
  assert.equal(insights.simulated,true)
  assert.equal(insights.series.length,7)
  assert.ok(insights.current.netCents>0)
  console.log('offline checkout, simulated payment, staff and write isolation OK')
}
run().catch(e=>{console.error(e);process.exitCode=1})
