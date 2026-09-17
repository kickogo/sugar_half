'use strict';
const cloud = require('wx-server-sdk');
const { createService } = require('./service');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const handle = createService({ db: cloud.database(), getOpenId: () => cloud.getWXContext().OPENID });
exports.main = async event => handle(event || {});
