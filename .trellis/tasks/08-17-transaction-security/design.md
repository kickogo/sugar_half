# Technical Design

## Scope

本阶段只建立可信交易入口，不完成完整订单 UI。涉及 `manageScores`、`syncCart`、`quickOrder`，以及为真实 goodsId 提供的最小商品查询与商品页适配。

## Existing Compatibility Problem

`miniprogram/pages/goods/goods.js` 使用数字 `id: 1..8`，加入购物车时把它作为 goodsId；`config/goods_data.json` 导入后由 CloudBase 自动生成 `_id`。安全云函数无法用数字 ID 查询真实商品。

解决方式：新增或扩展商品列表云函数，返回 `_id → goodsId`、展示字段和结构化 `specConfig`；商品页加载该数据。若云端为空，显示空/错误状态，不回退到不可信静态商品创建订单。

## Contracts

### Common Validation

新增纯函数模块或可注入 helper，负责：

- `quantity`: 有限正整数且不超过单项上限。
- `goodsId`: 非空字符串并限制长度。
- `spec`: 固定键集合，所有选择必须存在于 `goods.specConfig`。
- `requestId`: 当前用户范围内唯一、长度受限的字符串。

### syncCart

- 身份只取微信上下文。
- update/remove 先使用 `_id + _openid` 定位记录。
- add 根据 goodsId 读取上架商品，验证 spec，服务端生成 name/price/image 快照。
- 同款合并使用稳定结构化规格 key，不比较对象引用或不稳定字符串。

### quickOrder

- 根据当前用户购物车记录进行结算，不直接信任客户端传入快照。
- 重新读取商品和规格价格，使用整数分计算订单快照。
- 用 `_openid + requestId` 查重；已有订单直接返回同一 orderId。
- 创建订单、销量更新、购物车清理处于事务或具备可证明幂等的补偿边界。

### manageScores

- 删除 `event.openid || ...`，仅使用微信上下文。
- C 端入口只允许 `redeem`；`add/deduct` 不再由该公共 action 路由暴露。
- 兑换保持余额、库存、日志事务。

## Error Contract

外层继续兼容 `{ success, data?, errMsg? }`，内部增加稳定 code，例如 `INVALID_QUANTITY`、`FORBIDDEN`、`GOODS_OFF_SHELF`、`INVALID_SPEC`、`DUPLICATE_REQUEST`，页面按 code 映射提示。

## Data Compatibility

- 旧 cart 的字符串 spec 只读兼容；首次编辑或重新加入时写结构化 spec。
- 订单新字段采用新增方式；不得删除旧订单字段。
- 金额整数分若本阶段引入，保留旧元字段读取适配，迁移留到 catalog-pricing 子任务完成。

## Rollback

云函数逐个部署；商品查询和商品页真实 ID 先上线，再收紧 syncCart。每一步可回退到上一部署版本，不执行删除集合或批量改写。
