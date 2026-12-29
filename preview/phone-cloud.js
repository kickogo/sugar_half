// Copied only into the private, offline phone preview.
const seed = require('../mock/seed')
const dispatch = require('../mock/index').createMock(seed)
const products = seed.goods.map((g, i) => ({
  ...g, goodsId: 'goods-' + (i + 1), version: 1, priceCents: Math.round(g.price * 100)
}))
const ok = data => ({ result: { success: true, data } })
const read = (name, data) => dispatch({ name: 'mp_' + name, data })

function respond(name, data) {
  const { action } = data
  if (name === 'orderService') {
    if (action === 'staff.capabilities') return ok({ staffEnabled: true, canUseStaffWorkbench: true, role: 'super_admin' })
    if (action === 'staff.orderList') return read(name, { ...data, action: 'list' })
    if (action === 'staff.orderDetail') return read(name, { ...data, action: 'detail' })
    if (action === 'refund.staffList') return ok({ refunds: [], nextCursor: null, hasMore: false })
  }
  if (name === 'catalogAdminService') {
    if (action === 'list') {
      const items = products.filter(g => (!data.keyword || g.name.includes(data.keyword)) &&
        (data.status == null || data.status === '' || Number(data.status) === g.status))
      return ok({ items, hasMore: false, nextCursor: null })
    }
    const product = products.find(p => p.goodsId === data.goodsId)
    if (action === 'get' && product) return ok({ product })
  }
  if (name === 'adminRoleService') {
    if (action === 'listAdmins') return ok({ admins: [{ id: 'demo', version: 1, isCurrent: true, role: 'super_admin', displayName: '体验管理员' }] })
    if (action === 'listInvites') return ok({ invites: [] })
  }
  if (name === 'storeConfigService' && action === 'getAdmin') return read(name, { action: 'getPublic' })
  if (name === 'publicContentService' && action === 'getAdminContent') {
    return ok({ licenses: [], noticeDraft: null, publishedNotice: null })
  }
  if (['catalogAdminService', 'adminRoleService'].includes(name) ||
      (name === 'storeConfigService' && action !== 'getPublic') ||
      (name === 'publicContentService' && !action.startsWith('get')) ||
      /^(staff\.|refund\.(review|query|retry)|adjust|redeemBenefit)/.test(action)) {
    return { result: { success: false, code: 'DEMO_ONLY', errMsg: '体验版不执行运营操作' } }
  }
  return read(name, data)
}
module.exports = {
  ENV_ID: 'offline',
  callCloud(client, name, data = {}) {
    return Promise.resolve().then(() => JSON.parse(JSON.stringify(respond(name, data))))
  }
}