'use strict';

const { specKeysFor, specSectionsFor, optionName, calculatePriceCents, normalizeSpecOptions, formatMoney } = require('./goods-spec');
const valid = n => Number.isSafeInteger(n) && n >= 0;

function prepareAddon(addon) {
  if (!addon || typeof addon.goodsId !== 'string' || !addon.goodsId.trim() ||
      typeof addon.name !== 'string' || !addon.name.trim() || !valid(addon.priceCents) ||
      !valid(addon.addonPriceCents) || addon.addonPriceCents >= addon.priceCents) return null;
  const options = normalizeSpecOptions(addon.specConfig);
  // 加价购保持原有的首项规格，不能因普通商品的偏好默认值而多收费用。
  const spec = Object.fromEntries(specKeysFor(options).map(key => [key, optionName(options[key][0])]));
  const cents = calculatePriceCents(addon.addonPriceCents, spec, options);
  if (!valid(cents)) return null;
  const layers = specSectionsFor(options)
    .filter(({ key }) => key === 'filling' || key === 'filling2')
    .map(({ key, label }) => ({ key, label, names: options[key].map(optionName), index: 0 }));
  return { goodsId: addon.goodsId, name: addon.name + ' · ¥' + formatMoney(cents) + '（' + spec.size + '）', cents, spec, layers };
}

// 仅将顾客本次确认的活动传给对应结算页，不从外部链接自动加购。
let pending;
function requestAddon(ids, addon) {
  const token = pending = { ids: ids.join(','), addon };
  return () => { if (pending === token) pending = null; };
}
function consumeAddon(ids) {
  const request = pending;
  pending = null;
  return request && request.ids === ids.join(',') ? request.addon : null;
}
module.exports = { prepareAddon, requestAddon, consumeAddon };
