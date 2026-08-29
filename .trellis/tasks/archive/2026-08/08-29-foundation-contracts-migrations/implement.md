# 实施计划：跨阶段合同与兼容迁移地基

## 1. 实施顺序

### I01 — 盘点并冻结合同

- 对照 `config/order.interface.ts`、现有 schema、`orderService`、`benefitService` 和共享观测代码，列出现状与目标字段差异。
- 固化整数分、可信 OPENID、角色、响应/错误、cursor、幂等域和 feature flag 默认关闭合同。
- 交付：合同文档/schema 变更及旧客户端兼容矩阵。
- 验收：无外部参数依赖；不引入后续业务入口或生产开关。

### I02 — 加法 schema 与索引清单

- 更新订单、退款、权益、用户/角色、积分 ledger、地址、outbox、审计/安全事件和固定配置的加法 schema。
- 编写集合/复合索引/唯一约束部署清单及冲突预检。
- 交付：可审查 schema、索引清单和安全默认值测试。
- 验收：旧字段不删除；新字段缺失时兼容读取通过。

### I03 — 共享基础库

- 在 `cloudfunctions/_shared/**` 实现或扩展响应/错误、身份/角色、金额、cursor、幂等/CAS、flags、日志、outbox 和审计原语。
- 保持各原语无具体支付、退款、会员、权益或页面流程。
- 交付：共享模块及顺序/并发/越权/脱敏/fail-closed 单测。
- 验收：同业务键一次效果、冲突载荷拒绝、不同域不误去重。

### I04 — 可重放迁移

- 实现统一 scan/normalize/dry-run/apply/resume/report 管线。
- 实现旧 `isAdmin`、旧 `REFUND_REQUESTED` 和六种固定 ID 券规则迁移。
- 交付：迁移脚本、fixture、差异报告格式和人工复核清单。
- 验收：dry-run 零写；apply 可续跑；第二次 no-op；证据不足不猜测。

### I05 — 云函数部署依赖检查

- 核对每个实际云函数自身 `package.json`，补齐需运行 `wx-server-sdk` 的显式依赖。
- 增加自动检查，定位缺失依赖的具体函数。
- 交付：依赖声明、检查命令和缺依赖失败测试。
- 验收：部署包不再依赖根目录偶然安装状态。

### I06 — 集成回归与回滚演练

- 在全部新 flags 关闭下运行既有测试、共享模块测试、迁移 fixture 和旧响应兼容回归。
- 对迁移 dry-run/apply/重放、flags 回退和兼容旧入口做演练并保存结果。
- 交付：验收记录、冲突/待人工样例、回滚记录。
- 验收：满足 child PRD 全部 acceptance criteria 后才允许父任务 T02+ 开始依赖本合同。

## 2. 主要影响范围

- `config/order.interface.ts`
- `config/orders.schema.json`
- `config/benefits.schema.json`
- 用户、角色、积分、地址、outbox、审计及固定内容相关 schema/数据库说明
- `cloudfunctions/_shared/**`
- 各实际云函数的 `package.json`
- 新增迁移脚本、fixture、dry-run/差异报告与测试

具体文件以实施前仓库盘点为准；不得借本 child 修改支付/退款适配器、客户端页面或生产外部配置。

## 3. 验证门禁

- 共享单测覆盖整数分、身份/角色、错误包络、cursor、幂等/CAS、日志脱敏和 flags。
- 迁移测试覆盖 dry-run、apply、断点、第二次 no-op、冲突、人工复核及六种券映射。
- 现有测试与旧 fixture 回归通过，全部新 flags 关闭时行为兼容。
- `wx-server-sdk` 部署依赖检查对所有实际云函数通过。
- `git diff --check` 无格式错误；Trellis child `task.py validate` 通过。

## 4. 回滚点

- 关闭全部新 flags，切回兼容旧读写入口。
- 停止迁移 apply 并保留断点/差异报告；不删除加法字段、集合或原始证据。
- 共享模块按调用点逐项撤回，不反转已确认的幂等、审计或迁移事实。

## 5. 完成定义

- 本 child 独立验收全部通过，迁移可安全 dry-run 且无未解释的自动改写。
- 没有开启真实支付、退款、配送、消息、员工、会员或权益能力。
- 没有生产外部参数依赖；无阻塞性产品决策。
