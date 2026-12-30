'use strict';
const { initialShopContact, shopContactMethods } = require('../../utils/shop-contact');

const storeConfig = require('../../services/store-config');

Page({
  data: { ...initialShopContact },
  data: { loading:true, failed:false, store:null, keyword:'', matched:true, expanded:false },

  onShow() { return this.load(); },
  onHide() { this._request = null; this.closeShopContact(); },
  onUnload() { this.onHide(); },
  async load() {
    if (this._request) return;
    const token = this._request = {};
    this.setData({ loading:true, failed:false, store:null });
    try {
      const config = await storeConfig.getPublic();
      if (this._request !== token) return;
      const { name, address, phone, businessHours, coordinates, pickupEnabled, deliveryEnabled } = config;
      if (!name || !businessHours || !businessHours.open || !businessHours.close) throw new Error('门店资料不完整');
      const hasMap = coordinates && Number.isFinite(coordinates.latitude) && Number.isFinite(coordinates.longitude) &&
        Math.abs(coordinates.latitude) <= 90 && Math.abs(coordinates.longitude) <= 180;
      this.setData({
        loading:false,
        store:{ name, address:address || '', phone:phone || '', businessHours,
          pickupEnabled:pickupEnabled === true, deliveryEnabled:deliveryEnabled === true,
          coordinates:hasMap ? { latitude:coordinates.latitude, longitude:coordinates.longitude } : null }
      });
      this.filter(this.data.keyword);
    } catch (_) {
      if (this._request === token) this.setData({ failed:true, loading:false });
    } finally {
      if (this._request === token) this._request = null;
    }
  },
  filter(keyword) {
    const { store } = this.data;
    const matched = !store || ('甜讯 ToSweet ' + store.name + ' ' + store.address).toLowerCase().includes(keyword.trim().toLowerCase());
    this.setData({ keyword, matched });
  },
  onSearch(e) { this.filter(e.detail.value); },
  clearSearch() { this.filter(''); },
  locate() {
    const { store } = this.data;
    if (!store) return;
    const fallback = () => wx.showModal({ title:store.name, content:store.address || '请联系门店确认地址', showCancel:false });
    if (!store.coordinates || typeof wx.openLocation !== 'function') return fallback();
    wx.openLocation({ ...store.coordinates, name:store.name, address:store.address, fail:fallback });
  },
  toggle() { this.setData({ expanded:!this.data.expanded }); },
  selectStore() {
    if (this.data.store) wx.navigateBack({ delta:1, fail:() => this.goMenu() });
  },
  goMenu() { wx.switchTab({ url:'/pages/goods/goods' }); },
  ...shopContactMethods
});
