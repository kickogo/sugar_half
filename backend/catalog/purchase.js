'use strict';

const { keysFor, withLower, validConfig, exactKeys, formatSpec, canonicalSpecKey } = require('./layers');

function extend(base, BusinessError) {
  function singleSpec(input, config) {
    if (!validConfig(config)) throw new BusinessError('INVALID_SPEC', '商品夹心配置无效');
    if (!Object.hasOwn(config, 'filling2')) return input;
    if (!exactKeys(input, keysFor(config)) || !config.filling2.includes(input.filling2)) {
      throw new BusinessError('INVALID_SPEC', '请重新选择下层夹心');
    }
    const { filling2, ...single } = input;
    return single;
  }

  function normalizeSpec(input, config) {
    const normalized = base.normalizeSpec(singleSpec(input, config), config);
    if (Object.hasOwn(config, 'filling2')) return withLower(normalized, input.filling2);
    return normalized;
  }

  // 原计价器仍负责选项白名单、整数分加价与数量。两层均由服务器验证且不额外收费。
  function snapshot(goods, input, quantity) {
    const config = goods.specConfig;
    const calculate = base.trustedCartSnapshot || base.pricedOrderItem;
    const result = calculate(goods, singleSpec(input, config), quantity);
    if (Object.hasOwn(config, 'filling2')) {
      result.spec = withLower(result.spec, input.filling2);
      result.specText = formatSpec(result.spec);
      if (base.trustedCartSnapshot) result.specKey = canonicalSpecKey(result.spec);
    }
    return result;
  }

  return base.trustedCartSnapshot
    ? { ...base, normalizeSpec, formatSpec, canonicalSpecKey, trustedCartSnapshot: snapshot }
    : { ...base, normalizeSpec, pricedOrderItem: snapshot };
}

module.exports = { extend };
