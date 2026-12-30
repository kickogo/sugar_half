'use strict';

const { PRICED_SPEC_KEYS, specKeysFor, normalizeSpecOptions, formatMoney } = require('../../utils/goods-spec');

// 原有描述仍可单独使用。只识别英文名后的分隔符，不拆中文风味之间的竖线。
function menuCopy(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const divider = text.search(/[｜|]/);
  const hasName = divider > 0 && /^[a-zA-Z][^\u3400-\u9fff]*$/.test(text.slice(0,divider));
  const english = hasName ? text.slice(0, divider).trim() : '';
  const description = hasName ? text.slice(divider + 1).trim() : text;
  const sizesOnly = description.split(/[、,，/／]/).every(part => /^\d+(?:\.\d+)?\s*[寸吋]$/.test(part.trim()));
  return { english, desc: sizesOnly ? '' : description };
}

function menuCard(item) {
  const options = normalizeSpecOptions(item.specConfig);
  const keys = specKeysFor(options);
  const enabled = keys.every(key => options[key].length > 0);
  const quickAdd = enabled && keys.every(key => options[key].length === 1);
  let minimum = item.priceCents;
  let variablePrice = false;
  if (enabled) {
    for (const key of PRICED_SPEC_KEYS) {
      const cents = options[key].map(choice => choice.priceDeltaCents);
      const cheapest = Math.min(...cents);
      minimum += cheapest;
      if (Math.max(...cents) > cheapest) variablePrice = true;
    }
  }
  const valid = enabled && Number.isSafeInteger(minimum) && minimum >= 0;
  return {
    id:item.goodsId, goodsId:item.goodsId, name:item.name, category:item.category,
    image:item.imageUrl, imageUrl:item.imageUrl, stampText:item.stampText,
    ...menuCopy(item.desc),
    price:formatMoney(minimum).replace(/\.00$/, ''), priceCents:item.priceCents,
    specConfig:valid ? item.specConfig : null, quickAdd:valid && quickAdd, variablePrice:valid && variablePrice
  };
}

module.exports = { menuCard };
