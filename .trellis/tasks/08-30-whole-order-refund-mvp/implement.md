# Implementation Plan

## Phase 1 — Contracts and persistence

- 更新 orders/refunds schema、TypeScript interface、索引 manifest、生产配置示例和 foundation dry-run migration。
- 将 `outRefundNo` 设为唯一 canonical 字段，补齐退款聚合与追加式 history 合同。
- 新订单显式初始化 `refundStatus/refundId`，兼容旧订单读取。

Exit: schema/manifest 一致性与迁移 dry-run 测试通过。

## Phase 2 — Provider adapters

- 提取/复用 T02 API v3 公共密码学与 secret-ref 能力。
- 实现退款配置解析、test adapter、微信 v3 申请/查单适配器和通知纯处理器。
- 覆盖请求签名、响应验签、原始通知验签/解密、配置失败关闭和未知结果语义。

Exit: 全部适配器使用内存夹具测试，不访问真实微信或生产配置。

## Phase 3 — Refund domain and APIs

- 实现申请、详情、员工列表、审批/驳回、查单、失败重试、统一事实收敛。
- 接入可信 identity/role、幂等域、CAS、审计、outbox 与履约暂停守卫。
- 删除新流程对 `operate/requestRefund` 的依赖；保留必要兼容读取。
- 退款成功只执行确定性积分纠正钩子；无原奖励流水时审计 no-op。

Exit: 状态机、权限、幂等、并发、事实核对、终态单调性与副作用测试通过。

## Phase 4 — Customer order detail

- 增加前端退款 service。
- 改造订单详情申请确认/原因/状态卡片/刷新/错误重试。
- 订单列表仅增加正交退款徽标，不替换履约状态文本。

Exit: 页面测试覆盖资格、六状态、重复点击、onShow 刷新和迟到响应。

## Phase 5 — Quality and handoff

- 运行 orderService 定向测试、页面测试、根级测试、依赖检查和 `git diff --check`。
- 用 trellis-check 做独立审查并修复问题。
- 更新任务上下文、配置说明和开发日志；不创建生产索引、不部署回调、不执行真实退款。

## Expected Affected Files

- `cloudfunctions/orderService/index.js`
- `cloudfunctions/orderService/core.js`
- `cloudfunctions/orderService/refund/**`（新增）
- `cloudfunctions/orderService/payment/**`（仅公共能力抽取/复用所需改动）
- `cloudfunctions/orderService/test/**`
- `cloudfunctions/_shared/{identity,idempotency,audit,outbox}.js`（仅必要扩展）
- `miniprogram/services/refund.js`（新增）
- `miniprogram/pages/order-detail/**`
- `miniprogram/pages/orders/**`
- `test/**`
- `config/{refunds,orders}.schema.json`
- `config/{order.interface.ts,foundation.indexes.json,cloudbase.production.env.example}`
- `scripts/migrations/foundation-v1.js`

## Dependencies and Sequencing

- 已完成 T02 微信支付适配器。
- T03 完成后，T04 直接消费冻结的 staff API。
- T13 负责真实商户配置、云端索引、HTTPS 通知部署和小额实测。
