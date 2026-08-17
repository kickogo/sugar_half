# Technical Design

## Architecture

保留现有三层：

```text
Native Mini Program pages/components
        ↓ intent DTO
Cloud Functions: auth → validate → domain operation → response
        ↓ trusted writes
CloudBase collections + transactions
```

页面永远不拥有身份、最终价格、库存、积分或订单状态的最终解释权。

## Phase Boundaries

1. `transaction-security`：先收紧现有云函数入口，不改变 UI 信息架构。
2. `catalog-pricing`：统一 goods/spec 合同和整数分计价，提供兼容读取层。
3. `order-fulfillment`：在可信计价之上建立确认、支付和状态流。
4. `points-benefits`：把积分兑换扩展成权益实体和核销流程。
5. `quality-ux`：在稳定合同上统一请求封装、性能、日志和视觉体验。

## Core Contracts

### Identity

所有 C 端云函数从 `cloud.getWXContext().OPENID` 获取当前用户。管理员行为使用独立入口和服务端角色记录，不复用客户端可传 action/openid。

### Cart Intent

页面提交 `goodsId`、结构化 `spec`、正整数 `quantity`。云函数读取 goods，验证规格，计算快照，并使用 `_openid` 隔离读写。

### Checkout Intent

页面提交选中项 ID、履约方式、地址/自提信息和 `requestId`。云端在事务边界重新读取购物车和商品，生成金额与订单快照；相同 openid + requestId 返回同一订单。

### Money

新合同使用整数分。兼容旧 `price` 元字段时在单一适配边界转换，不让页面和多个云函数各自换算。

### Result

云函数保持 `{ success, data?, errMsg? }` 外层合同，同时内部使用稳定错误码，页面将错误码映射为中文提示。

## Compatibility and Migration

- 数据结构变化采用新增字段、双读或一次性迁移脚本；旧字段在验证完成前不删除。
- 订单保存商品、规格、单价和图片快照，商品后续变化不影响历史。
- 每个迁移记录执行条件、幂等性、验证查询和回滚/补偿方式。
- 当前分支实际与 `origin/toSweet_futrue` 同步；其 upstream 误设为 `origin/Tosweet`。实现前将 upstream 修正为同名远端分支，不合并 `origin/Tosweet` 的旧合并提交。

## Verification Strategy

- 纯函数：Node 单元测试覆盖数量、规格、计价、状态机。
- 云函数：使用 SDK/数据库适配器注入或 mock 覆盖越权、并发、回滚、幂等。
- 页面：微信开发者工具编译、关键交互检查和真机安全区/弱网检查。
- 跨层：固定商品 fixture 从选择到订单快照执行往返测试。

## Rollback

- 每个子任务独立提交，禁止五阶段混合提交。
- 数据迁移前导出受影响集合并验证恢复方式。
- 新合同通过 feature flag 或兼容读取逐步切换；云函数部署失败可回退到上一可用版本。
