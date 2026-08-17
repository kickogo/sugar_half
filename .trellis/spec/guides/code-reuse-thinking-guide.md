# Code Reuse Thinking Guide

## 搜索后再新增

新增常量、字段、规格或云函数调用前先用 `rg` 搜索。项目当前已有明显重复：

- 首页 `hotProducts/newProducts`、商品页 `allGoods`、数据库 `goods` 三套商品数据。
- 页面规格选项、购物车规格文本和数据库 `specConfig` 多套表达。
- 多个页面重复 `wx.cloud.callFunction` 的 loading/error/toast 处理。

## 单一所有者

- 商品与规格：`goods` 集合拥有，页面只持有投影。
- 云环境：`App.globalData.env` 拥有。
- 全局视觉 token：`app.wxss` 拥有。
- 数据字段：`config/*.interface.ts` + schema +数据库说明共同维护。
- 订单金额：下单云函数拥有最终结果。

## 抽取顺序

1. 先统一数据合同和调用方。
2. 再抽纯函数，如规格计价、购物车合并、输入校验。
3. 最后抽 UI 组件和云调用封装。

不要为了消除几行重复制造跨云函数不可部署的共享依赖。抽取后必须确认微信开发者工具打包和云函数部署边界。
