'use strict';

const { BusinessError, validateId } = require('./core');
const { pricedOrderItem, validateQuantity } = require('./pricing');

function validateAddonSelection(value) {
  if (value == null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BusinessError('ADDON_SELECTION_INVALID', '加价购选择无效');
  if (Object.keys(value).some(key => !['goodsId', 'spec', 'quantity'].includes(key))) throw new BusinessError('ADDON_SELECTION_INVALID', '加价购选择包含无效字段');
  if (!Number.isSafeInteger(value.quantity) || value.quantity !== 1) throw new BusinessError('ADDON_SELECTION_INVALID', '加价购商品每单限购一件');
  return { goodsId: validateId(value.goodsId, '加价购商品ID'), spec: value.spec, quantity: 1 };
}

function isAddonProduct(goods) {
  return Boolean(goods && goods.status === 1 && goods.addonEnabled === true
    && Number.isSafeInteger(goods.priceCents) && goods.priceCents > 0
    && Number.isSafeInteger(goods.addonPriceCents) && goods.addonPriceCents >= 0
    && goods.addonPriceCents < goods.priceCents);
}

function pricedAddonItem(goods, spec, quantity) {
  if (!isAddonProduct(goods)) throw new BusinessError('ADDON_UNAVAILABLE', '该加价购商品暂不可用');
  validateQuantity(quantity);
  const item = pricedOrderItem(goods, spec, quantity);
  const addonUnitPriceCents = goods.addonPriceCents + item.unitPriceCents - goods.priceCents;
  if (!Number.isSafeInteger(addonUnitPriceCents) || addonUnitPriceCents < 0) throw new BusinessError('ADDON_UNAVAILABLE', '该加价购商品价格配置无效');
  return { ...item, unitPriceCents: addonUnitPriceCents, unitPrice: addonUnitPriceCents / 100, addon: true, regularUnitPriceCents: item.unitPriceCents };
}

function publicAddon(goods) {
  return { goodsId: goods._id, name: goods.name, imageUrl: goods.imageUrl || '', addonPriceCents: goods.addonPriceCents, priceCents: goods.priceCents, specConfig: goods.specConfig };
}

module.exports = { isAddonProduct, pricedAddonItem, publicAddon, validateAddonSelection };
