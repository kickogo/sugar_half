'use strict';

const { createOperationsPage } = require('../../utils/operations-page');

Page(createOperationsPage({
  title: '管理员管理',
  description: '后续可在这里通过受控流程新增管理员并查看权限变更记录。'
}));
