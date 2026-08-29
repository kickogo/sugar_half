# T01 验收记录

日期：2026-08-29

## 结论

- T01 的基础合同、加法 schema、共享原语、fixture/内存迁移和云函数部署依赖检查已实现。
- 没有连接或写入 CloudBase；迁移默认 `dry-run`，`apply` 必须显式传入 `confirmApply: true` 和受控 adapter。
- 六个新 feature flags 全部为 `false`；缺失、未知和非法配置均 fail closed。
- 没有实现或开启真实支付、退款、配送、订阅消息、员工、会员或权益预约业务入口。

## 自动化验证

| 检查 | 结果 |
| --- | --- |
| `npm test` | 72/72 通过 |
| T01 + orderService + benefitService 专项测试 | 41/41 通过 |
| `npm run check:cloudfunctions` | 通过；8 个引用 SDK 的云函数均声明本地 `wx-server-sdk` 运行依赖 |
| 新增/修改 JS `node --check` | 13/13 通过 |
| `python .trellis/scripts/task.py validate .trellis/tasks/08-29-foundation-contracts-migrations` | 通过 |
| T01 目标文件 `git diff --check` | 通过 |

仓库全量 `git diff --check` 仍报告既有 dirty 文件 `数据结构命名规范.md` 的尾随空格；该文件不属于 T01，实施过程中未修改。

## 迁移与人工复核样例

- 缺少订单总金额：`MISSING_LEGACY_MONEY`，记入冲突清单，不写入推测值。
- 无法精确换算为整数分：`UNSAFE_LEGACY_MONEY`，记入冲突清单。
- `REFUND_REQUESTED` 缺少可信前序状态：保留原主状态证据、暂停履约并标记人工复核；不写迁移完成版本，补证据后可重跑。
- 旧 `isAdmin` 或记录自带 `staff/admin`：不授予角色；只有外部可信角色映射可以迁移受保护角色。
- 未知固定券 ID：`UNKNOWN_FIXED_VOUCHER_ID`，人工复核；不按标题猜规则。
- CAS 期间记录发生变化：`VERSION_CONFLICT`，单条隔离并继续报告。

## 回滚演练

- flags 配置保持全部关闭，兼容读取测试证明旧订单、用户和权益记录仍可读取。
- 停止注入迁移 adapter 即停止任何 apply；断点 cursor 和报告可保留。
- 回滚调用方时不删除新增集合、字段、迁移版本、状态历史、outbox 或审计证据。
- 本 child 没有生产外部参数依赖；真实商户支付/退款参数、腾讯地图 Key、门店坐标和订阅模板留给父任务后续阶段。
