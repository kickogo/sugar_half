'use strict';

const storeConfig = require('../services/store-config');
const { published } = require('./decoration');

// Customer contact is a merchant telephone number and an uploaded WeChat QR.
const initialShopContact = Object.freeze({
  shopContactOpen: false, shopContactQr: '', shopContactPhone: '', shopContactLoading: false
});

const shopContactMethods = {
  onShopContact() {
    const request = this._shopContactRequest = {};
    const source = published(wx);
    this.setData({
      shopContactOpen: true,
      shopContactQr: source.wechatQr || '',
      shopContactPhone: this.data.customerServicePhone || this.data.storePhone || '',
      shopContactLoading: true
    });
    return storeConfig.getPublic().then(config => {
      if (this._shopContactRequest !== request || !this.data.shopContactOpen) return;
      this.setData({ shopContactPhone: config.phone || '', shopContactLoading: false });
    }).catch(() => {
      if (this._shopContactRequest !== request || !this.data.shopContactOpen) return;
      this.setData({ shopContactLoading: false });
    });
  },
  onCloseShopContact() {
    this._shopContactRequest = null;
    this.setData({ shopContactOpen: false });
  },
  onShopContactMove() {},
  onShopPhone() {
    if (this.data.shopContactPhone) wx.makePhoneCall({ phoneNumber: this.data.shopContactPhone });
  },
  closeShopContact() {
    this._shopContactRequest = null;
    if (this.data.shopContactOpen) this.setData({ shopContactOpen: false });
  }
};

module.exports = { initialShopContact, shopContactMethods };
