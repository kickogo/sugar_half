# Research: 主 PRD 缺失功能代码证据

- Query: 盘点 8 个客户端页面、云函数及现有占位、硬编码、未完成路径，重点覆盖支付/退款/配送/通知、积分券、我的/地址/客服/公告证照、员工能力。
- Scope: internal
- Date: 2026-08-29

## Findings

### 页面范围

当前小程序只注册了 8 个客户端页面：首页、点单、积分商城、购物车、我的、结算、订单列表、订单详情。项目中没有独立的地址簿、客服、公告/证照或员工端页面，因此相关入口若存在，只能是占位、系统能力调用或后端碎片，尚未形成完整用户流程。

### 可直接纳入 PRD 的代码证据（20 个锚点）

1. `miniprogram/app.json:2` — 页面清单只有 8 个客户页面；未注册地址簿、客服、公告/证照和员工工作台页面。
2. `miniprogram/pages/index/index.js:40` — 首页会员/积分入口能跳转，但“联系客服”只显示“客服将在营业时间内回复”的 Toast，没有会话、电话或工单动作。
3. `miniprogram/pages/goods/goods.js:122` — 自取/配送模式只写入页面状态和本地存储；点单页本身没有服务端门店、配送范围或营业能力校验。
4. `miniprogram/pages/cart/cart.wxml:4` — 购物车顶部硬编码“预计 05-24 11:00 开始配送”；同一区块的门店名称和“编辑”也不是动态履约选择流程。
5. `miniprogram/pages/checkout/checkout.wxml:5` — 页面明确标注“测试支付”“测试通知只记录”，配送超距提示同样依赖测试路径。
6. `miniprogram/pages/checkout/checkout.js:45` — 地址仅通过一次性 `wx.chooseAddress` 导入当前表单，未实现地址新增、编辑、删除、默认地址与地址列表。
7. `miniprogram/pages/checkout/checkout.js:89` — 创建订单只提交购物车项、履约方式、时段和地址，没有权益/代金券参数，积分商城已兑换权益无法在结算中核销。
8. `miniprogram/pages/orders/orders.js:20` — 订单页只有分页拉取和进入详情，未提供状态筛选、搜索、再次购买或售后入口编排。
9. `miniprogram/pages/order-detail/order-detail.wxml:9` — 详情页面向顾客的操作仅为测试支付、取消和申请退款；没有退款进度、驳回/失败原因或再次发起等售后呈现。
10. `miniprogram/pages/scores/scores.js:214` — 积分商城兑换成功后只展示权益码并刷新列表；没有跳转下单、适用商品/门槛校验或顾客自助使用动作。
11. `miniprogram/pages/my/my.js:30` — “我的”中只有订单和购物车能跳转；地址、个人资料、账号设置、客服、点单指南、证照信息均统一提示“开发中”。
12. `miniprogram/pages/my/my.wxml:17` — 页面宣称生日蛋糕 8 折、优先配送、消费双倍积分，但当前没有对应会员规则、资格校验或履约/计分实现。
13. `cloudfunctions/getUserInfo/index.js:21` — 用户云函数只读取已有用户或返回默认积分/VIP 状态，没有创建、资料更新、会员开通或账号设置能力。
14. `cloudfunctions/orderService/core.js:164` — 已支付订单申请退款仅直接转为 `REFUND_REQUESTED`；没有审核、退款处理中、成功、失败、驳回等状态，也不支持完成订单进入售后。
15. `cloudfunctions/orderService/index.js:101` — 配送路由默认使用测试适配器，并返回固定测试距离/时长；真实腾讯路线仅在显式配置后启用。
16. `cloudfunctions/orderService/core.js:208` — 能力接口硬编码支付模式和通知模式为 `test`，从契约层确认真实微信支付与真实通知尚未接入。
17. `cloudfunctions/orderService/index.js:241` — 状态变化通知只写 `order_notifications` 审计记录，结果为 `TEST_RECORDED`，没有订阅消息、短信或站内消息投递。
18. `cloudfunctions/orderService/index.js:236` — 测试支付只更新订单状态/商品销量并记录支付尝试，没有发放消费积分；与首页和“我的”的积分/双倍积分宣传不一致。
19. `cloudfunctions/benefitService/index.js:80` — 后端已有 staff/admin 权益核销和幂等校验，但 8 个页面中没有员工扫码/输码核销界面，能力无法由员工端正常使用。
20. `cloudfunctions/orderService/index.js:323` — 订单推进仅在 `ORDER_ADMIN_TEST_MODE` 下开放，且仍按当前顾客 `_openid` 查找订单；不是具备员工身份、订单池和权限审计的履约工作台。

### PRD 结论

- 支付、退款、配送和通知目前主要是测试适配器或单状态占位，不能描述为生产闭环。
- 积分商城的“兑换和生成权益码”已有后端闭环，但“下单用券”未接入；消费积分发放、退款冲正和会员倍数也未实现。
- “我的”是缺失功能最集中页面：地址簿、资料/账号、客服、点单指南、公告/证照及会员权益均未完成。
- 员工能力只有权益核销和测试订单推进等后端碎片，没有员工登录、工作台、订单履约、退款审核、通知与审计的集成流程。

## Files Found

- `miniprogram/app.json` — 客户端页面注册清单。
- `miniprogram/pages/index/index.js` — 首页辅助入口与客服占位。
- `miniprogram/pages/goods/goods.js` — 点单履约模式选择。
- `miniprogram/pages/cart/cart.wxml` — 购物车硬编码履约信息。
- `miniprogram/pages/checkout/checkout.js` — 地址导入和订单提交参数。
- `miniprogram/pages/checkout/checkout.wxml` — 测试支付/通知提示。
- `miniprogram/pages/orders/orders.js` — 订单列表能力边界。
- `miniprogram/pages/order-detail/order-detail.wxml` — 顾客订单操作入口。
- `miniprogram/pages/scores/scores.js` — 积分权益兑换路径。
- `miniprogram/pages/my/my.js` — “我的”菜单占位。
- `miniprogram/pages/my/my.wxml` — 未落地会员权益宣传。
- `cloudfunctions/getUserInfo/index.js` — 用户资料读取边界。
- `cloudfunctions/orderService/core.js` — 订单状态机与能力声明。
- `cloudfunctions/orderService/index.js` — 测试支付、路由、通知和订单推进实现。
- `cloudfunctions/benefitService/index.js` — 积分权益兑换/核销后端能力。

## Code Patterns

- 客户端通过 `wx.cloud.callFunction` 调用聚合云函数，但页面入口和后端能力未一一闭环。
- 支付、路线、通知采用适配器模式；路线存在生产实现，支付与通知仍只有测试记录。
- 积分权益使用事务和请求幂等键实现兑换/核销，适合复用到结算用券和退款冲正，但目前尚未串接订单域。
- “我的”未完成功能集中以 `wx.showToast({ title: '开发中' })` 作为占位。

## External References

- 无；本轮为仓库内部代码审计。

## Related Specs

- `.trellis/spec/miniprogram/index.md` — 小程序端页面与服务调用约定。
- `.trellis/spec/cloudfunctions/index.md` — 云函数分层、身份与错误处理约定。
- `.trellis/spec/database/index.md` — 数据集合和一致性约定。

## Caveats / Not Found

- 未找到独立地址、客服、公告、证照或员工端页面；结论基于 `app.json` 注册页和全仓页面入口审计。
- 真实腾讯地图路线代码已存在，不能将“配送”整体描述为完全未开发；缺口是生产配置、动态门店/营业能力、履约派送和员工端闭环。
- 权益兑换与员工核销后端已存在，不能将积分商城描述为纯静态页；缺口主要在用券下单、积分赚取/冲正和员工交互界面。
