'use strict';

// Compatibility endpoint for already-published clients. One-click checkout
// cannot collect an authoritative fulfillment slot/address, so it must fail
// closed instead of creating an incomplete order or increasing sales early.
exports.main = async () => ({
  success: false,
  code: 'CHECKOUT_CONFIRMATION_REQUIRED',
  errMsg: '请更新小程序后在订单确认页选择履约方式与时段'
});
