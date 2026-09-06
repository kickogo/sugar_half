'use strict';

const { createOperationsPage } = require('../../utils/operations-page');

Page(createOperationsPage({
  title: '门店设置',
  description: '后续可在这里维护门店资料、营业时间和履约配置。'
}));
