# CloudBase Database Guidelines

## 数据源

项目使用 `wx-server-sdk` 的 CloudBase Database，不使用 ORM。现有集合为：

- `goods`：商品、上下架、基础价格与规格配置
- `cart`：按 `_openid` 隔离的购物车快照
- `orders`：下单时的商品与金额快照
- `users`：会员和积分余额
- `scores_store`：积分商品与库存
- `scores_log`：积分变动审计记录

字段契约见 `config/数据库结构说明.md` 和 `config/*.interface.ts`。

## 身份与所有权

- 身份只能来自 `cloud.getWXContext().OPENID`。
- 禁止用 `event.openid` 覆盖调用者身份。现有 `manageScores` 的兼容写法属于高风险技术债，后续必须移除。
- 更新或删除用户资源时，查询条件必须同时包含 `_openid`。仅凭客户端传入文档 ID 操作是禁止模式；`syncCart` 当前按 ID 直接写入属于待修复项。
- 管理员操作必须有服务端角色校验，不能通过隐藏按钮或客户端 action 名称授权。

## 查询与写入

- 所有客户端数组、数量、字符串和对象在使用前验证类型、长度与取值范围。
- 商品查询必须验证 `status === 1`；购物车快照不可作为最终价格来源。
- 规格必须按 `goods.specConfig` 服务端核验并计价，不能信任页面拼接的规格文本或 `price`。
- 金额计算统一使用明确精度策略；上线支付前建议改为整数分，避免浮点金额。
- 列表查询设置排序、分页上限，并为 `_openid`、`status`、`category` 等高频过滤字段建立索引。

## 事务与幂等

`manageScores/redeemScoreItem` 展示了 `db.startTransaction()` 的现有事务模式。以下流程必须原子化或设计补偿：

- 扣积分 + 扣库存 + 写积分日志
- 创建订单 + 更新销量 + 清理购物车
- 支付回调 + 订单状态迁移

订单创建需要客户端请求 ID 或幂等键，防止重试产生重复订单。状态迁移只能沿允许的状态机前进。

## 命名和时间

- 集合名使用小写 snake_case，如 `scores_store`。
- 字段使用 lowerCamelCase，如 `requiredScores`、`createdAt`。
- CloudBase 系统字段保留 `_id`、`_openid`。
- 当前时间字段使用毫秒时间戳 `Date.now()`；新增字段保持一致，并在展示边界格式化。
