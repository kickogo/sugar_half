'use strict';

// 本次打开小程序期间在手记之间共享，不持久化到本地或发给门店。
module.exports = { following: false, likes: new Set(), comments: new Map() };
