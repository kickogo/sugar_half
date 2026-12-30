// Copied only into the private, offline phone preview.
const seed = require('../mock/seed')
const dispatch = require('../mock/index').createMock({
  ...seed, createOperations: require('../mock/operations').createOperations,
  createCatalog: require('../mock/catalog').createCatalog
})
const ok = data => ({ result: { success: true, data } })
const read = (name, data) => dispatch({ name: 'mp_' + name, data })

function respond(name, data) {
  const { action } = data
  if (name === 'orderService' && /^(staff\.|refund\.(staffList|review|query|retry)$)/.test(action)) return read(name, data)
  if (name === 'adminRoleService') {
    if (action === 'listAdmins') return ok({ admins: [{ id: 'demo', version: 1, isCurrent: true, role: 'super_admin', displayName: '体验管理员' }] })
    if (action === 'listInvites') return ok({ invites: [] })
  }
  if (name === 'storeConfigService' && action === 'getAdmin') return read(name, { action: 'getPublic' })
  if (name === 'publicContentService' && action === 'getAdminContent') {
    return ok({ licenses: [], noticeDraft: null, publishedNotice: null })
  }
  if (name === 'adminRoleService' ||
      (name === 'storeConfigService' && action !== 'getPublic') ||
      (name === 'publicContentService' && !action.startsWith('get')) ||
      /^(staff\.|refund\.(review|query|retry)|adjust)/.test(action)) {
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
