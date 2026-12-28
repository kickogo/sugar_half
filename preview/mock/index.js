'use strict';

const { createShop } = require('./shop');
const { createMember } = require('./member');

const publicAccess = { staffEnabled: false, canUseStaffWorkbench: false, role: null };
const emptyPage = { items: [], nextCursor: null, hasMore: false };
function empty(name, action) {
  if (name === 'getCartList' || name === 'getRecommendGoods') return [];
  if (name === 'getGoodsList') return emptyPage;
  if (name === 'benefitService' && action === 'club.summary') return { enabled:false };
  if (name === 'benefitService' && action === 'club.ledger') return emptyPage;
  if (name === 'getUserInfo') return { scores: 0 };
  if (name === 'orderService' && action === 'list') return { orders: [], nextCursor: null, hasMore: false };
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

function createMock({ goods, scores, offers, now = Date.now }) {
  const profile = { nickName:'小甜', avatarUrl:'', memberStatus:'ACTIVE', scores:1680 };
  const club = offers && require('./club').createClub(profile,offers,now);
  const shop = createShop({ goods, now, club });
  const member = createMember({ scores, now, profile, club });
  return ({ name: api, data = {} }, scene = 'normal') => {
    if (typeof api !== 'string' || !api.startsWith('mp_')) throw new Error('未配置模拟接口');
    const name = api.slice(3);
    if (!customerShop.includes(name) && !customerMember.includes(name)) throw new Error('未配置模拟接口');
    const { action } = data;
    if (scene === 'error') throw new Error('模拟加载失败');
    if (name === 'orderService' && action === 'staff.capabilities') {
      return { result: { success: true, data: { ...publicAccess } } };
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
    return { result: structuredClone((customerShop.includes(name) ? shop : member)(name, data)) };
  };
}

module.exports = { createMock };
