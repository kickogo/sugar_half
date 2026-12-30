'use strict';

const { createShop } = require('./shop');
const { createMember } = require('./member');
const { createClub, emptyCollection } = require('./club');

const publicAccess = { staffEnabled: false, canUseStaffWorkbench: false, role: null };
const emptyPage = { items: [], nextCursor: null, hasMore: false };
function empty(name, action) {
  if (name === 'getCartList' || name === 'getRecommendGoods') return [];
  if (name === 'getGoodsList') return emptyPage;
  if (name === 'catalogAdminService' && action === 'list') return emptyPage;
  if (name === 'benefitService' && action === 'club.summary') return { enabled:false };
  if (name === 'benefitService' && action === 'club.collection') return emptyCollection();
  if (name === 'benefitService' && action === 'club.ledger') return emptyPage;
  if (name === 'getUserInfo') return { scores: 0 };
  if (name === 'orderService' && ['list', 'staff.orderList'].includes(action)) return { orders: [], nextCursor: null, hasMore: false };
  if (name === 'benefitService' && ['listStore', 'listBenefits'].includes(action)) return emptyPage;
  if (name === 'addressService' && action === 'list') return { addresses: [] };
  if (name === 'accountService' && action === 'getProfile') {
    return { profile: { nickName: '微信用户', avatarUrl: '', memberStatus: 'NONE', scores: 0 } };
  }
  if (name === 'accountService' && action === 'getDeactivation') return { deactivation: null };
  if (name === 'publicContentService' && action === 'getPublishedNotice') return { notice: null };
  if (name === 'publicContentService' && action === 'getPublishedLicenses') return { licenses: [] };
}

const customerShop = ['getCartList', 'getGoodsList', 'getGoodsDetail', 'getRecommendGoods', 'syncCart', 'orderService'];
const customerMember = ['getUserInfo', 'accountService', 'addressService', 'benefitService', 'publicContentService', 'storeConfigService'];

function createMock({ goods, scores = [], offers, now = Date.now, createOperations, createCatalog, readPairings }) {
  scores = scores.map(row=>({...row}));
  if (offers) offers = offers.map(row=>({...row}));
  const profile = { nickName:'小甜', avatarUrl:'', memberStatus:'ACTIVE', scores:1680 };
  const orders = [];
  const club = offers && createClub(profile,offers,now,orders);
  const catalog = createCatalog && createCatalog(goods, now);
  const operations = createOperations && createOperations({profile,club,store:scores,offers,now,orders,goods});
  const getPairings = readPairings || (catalog && (() => catalog({action:'getPairings'}).data));
  const shop = createShop({ goods, now, club, orders, getPairings, staffEnabled: Boolean(catalog) });
  const member = createMember({ scores, now, profile, club });
  return ({ name: api, data = {} }, scene = 'normal') => {
    if (typeof api !== 'string' || !api.startsWith('mp_')) throw new Error('未配置模拟接口');
    const name = api.slice(3);
    const adminCatalog = catalog && name === 'catalogAdminService';
    if (!adminCatalog && !customerShop.includes(name) && !customerMember.includes(name)) throw new Error('未配置模拟接口');
    const { action } = data;
    if (scene === 'error') throw new Error('模拟加载失败');
    if (operations && name === 'benefitService' && (action?.startsWith('ops.') || action === 'redeemBenefit')) {
      return {result:structuredClone(operations(data,scene))};
    }
    const staffRequest = name === 'orderService' && /^(staff\.|refund\.(staffList|review|query|retry)$)/.test(action);
    if (staffRequest) {
      const forged = ['_openid', 'openid', 'OPENID', 'role', 'isAdmin', 'actor'].some(key => key in data);
      if (action === 'staff.capabilities' && !forged) {
        const access = operations || catalog ? { staffEnabled: true, canUseStaffWorkbench: true, role: 'super_admin' } : publicAccess;
        return { result: { success: true, data: { ...access } } };
      }
      if (!catalog || forged) return { result: { success: false, code: 'STAFF_FORBIDDEN', errMsg: '仅限商家预览' } };
      if (action.startsWith('refund.')) return { result: { success: false, code: 'REFUND_DISABLED', errMsg: '离线体验不处理商家退款' } };
    }
    if (scene === 'empty') {
      const value = empty(name, action);
      if (value !== undefined) return { result: { success: true, data: structuredClone(value) } };
      if (!(name === 'storeConfigService' && action === 'getPublic') &&
          !(name === 'publicContentService' && action === 'getPublicOverview') &&
          !(name === 'orderService' && action === 'getConfig')) {
        return { result: { success: false, code: 'PREVIEW_EMPTY', errMsg: '暂无数据，请切换至正常场景' } };
      }
    }
    if (adminCatalog) return { result: structuredClone(catalog(data)) };
    if (staffRequest) return { result: structuredClone(shop('staffOrderService', data)) };
    return { result: structuredClone((customerShop.includes(name) ? shop : member)(name, data)) };
  };
}

module.exports = { createMock };
