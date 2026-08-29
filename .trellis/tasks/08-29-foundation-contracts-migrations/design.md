# 技术设计：跨阶段合同与兼容迁移地基

## 1. 边界

本 child 只建设共享合同、加法数据结构、兼容迁移和基础库，不兑现后续业务能力。所有新能力默认关闭，旧接口在兼容层继续工作。

建议分层：

- `config/**`：接口、schema、集合/索引和 feature flag 文档。
- `cloudfunctions/_shared/**`：响应、错误、身份/角色、幂等、cursor、条件更新、日志、outbox 与审计工具。
- 迁移脚本目录：dry-run/apply、分页断点、差异报告和重复执行保护。
- 各云函数 `package.json`：部署运行依赖声明；检查脚本只验证，不代替部署。

## 2. 冻结合同

### 2.1 身份与权限

- 请求身份只取 `getWXContext().OPENID`，并在服务端读取 `customer/staff/admin` 角色。
- 公开写入口忽略或拒绝 OPENID、role、isAdmin 等身份字段。
- 角色写入函数与普通业务函数分离；旧 `isAdmin` 仅由迁移读取一次，不作为运行时授权来源。

### 2.2 金额、响应与分页

- 新权威金额字段均以 `*Cents` 保存为安全整数。
- 兼容读取可把合法旧元字段转换为整数分；无法无损转换的行进入迁移冲突报告。
- 成功/失败包络保持 `{ success, data?, code?, errMsg? }`，内部异常不下发。
- cursor 编码完整稳定排序键并包含 `_id` tie-breaker；非法或被篡改 cursor 返回稳定错误。

### 2.3 幂等与条件更新

- 幂等记录至少区分订单创建、支付事件、退款操作、权益操作、积分 ledger 和运营动作六类域。
- 幂等键与可信所有者/聚合 ID 绑定；同键同载荷返回原结果，同键冲突载荷拒绝。
- 并发状态变更使用事务或 CAS 条件；工具只提供原语，不在本 child 实现支付、退款、券或积分业务动作。

## 3. 加法数据设计

| 集合 | 本 child 增加的合同 | 安全默认/约束 |
|---|---|---|
| `orders` | `subtotalCents/discountCents/deliveryFeeCents/totalPriceCents`，可选快照、状态历史、`refundStatus/refundId/paymentTransactionId` | 缺 `refundStatus` 视为 `NONE`；旧主状态兼容读取 |
| `refunds` | 每订单聚合、外部退款号、金额分、状态、审计时间 | `orderId` 和外部退款号唯一；不在本 child 发起退款 |
| `benefits` | `RESERVED`、`usageRule/ruleVersion`、预占和使用字段 | owner 稳定分页；规则不可由标题推导 |
| `users/roles` | 会员默认值、`pointsDebt`、受保护角色 | 缺角色视为 `customer`；旧 `isAdmin` 不参与长期授权 |
| `score_ledgers` | 来源、变化量、余额/债务结果、确定性来源 ID | 不可变；本 child 不发放/撤销积分 |
| `addresses` | owner、默认标记、稳定排序字段 | 本 child 不实现 CRUD |
| `outbox` | 确定性事件 ID、类型、聚合 ID、状态、重试元数据 | 不保存第三方原始载荷；本 child 不发送消息 |
| 审计/安全事件 | 操作者哈希、动作、资源、结果码、时间 | 不可变、脱敏 |
| 固定公开配置/内容 | 发布状态、版本、结构化内容和 flags | 默认未发布/关闭；本 child 不提供维护 UI |

索引采用显式文档和部署清单管理。创建前先检查现有数据冲突；唯一约束无法满足时停止该索引 apply 并输出待人工行。

## 4. 迁移设计

迁移统一执行管线：

1. **scan**：稳定按完整排序键分页，记录断点，不写数据库。
2. **normalize**：计算目标字段并分类为 `would_update/skipped/conflict/manual_review`。
3. **dry-run report**：输出数量、资源 ID 和原因码，不记录敏感明文。
4. **apply**：只有显式 apply 才按 CAS/事务写入，并保存迁移版本和原始证据引用。
5. **resume/replay**：断点续跑；已达到目标版本的记录跳过，第二次完整执行无变更。

### 4.1 旧退款状态

- `orders.status != REFUND_REQUESTED`：仅补安全默认 `refundStatus`，不改主状态。
- `orders.status = REFUND_REQUESTED`：优先从状态历史/审计证据恢复原履约状态，并写 `refundStatus=REQUESTED`。
- 无可靠证据：保留人工复核标记及原值证据，暂停履约，不猜测为 `PAID`、退款成功或其他状态。

### 4.2 旧角色

- 按可信控制台/既有服务端记录生成角色迁移候选。
- 旧 `isAdmin` 与可信来源冲突时进入人工清单；不得由客户端可写字段直接生成 admin。
- 迁移后运行时只读取受保护角色合同。

### 4.3 六种券规则

- 使用固定 `scores_store` 商品 ID 映射结构化 `usageRule` 和 `ruleVersion`。
- 10/20/30/50 元券分别使用父 PRD 已锁定的 50/100/150/200 元商品小计门槛；8 寸券只标记 8/10 寸适用范围；全场 8 折作用于商品小计。
- 本 child 只迁移规则合同，不实现兑换、预占、计价或核销动作。ID 无法唯一匹配时进入人工清单，禁止解析标题猜测。

## 5. 共享观测与失败处理

- 结构化日志只允许 service/action/requestHash/resourceId/duration/errorCode 等白名单字段。
- 统一错误映射保留可机读 code 和安全 errMsg；数据库异常、迁移冲突和配置缺失分别可观测。
- feature flag 未配置、非法或关闭时均为 false；不得自动启用测试适配器。
- outbox/audit 基础库写入失败时调用方得到确定性失败，不产生半条成功记录。
- 监控基线覆盖迁移冲突、重复幂等载荷、越权尝试、cursor 错误和部署依赖缺失。

## 6. 部署依赖检查

- 枚举实际云函数目录而非复制根依赖。
- 对引用 `wx-server-sdk` 的函数检查自身 `package.json` 的运行依赖和 lockfile/安装产物一致性。
- 测试需构造缺依赖样例并稳定失败，错误指出具体函数；不得自动修改或上传生产环境。

## 7. 测试与回滚

- 单测：金额归一化、错误包络、cursor、防篡改、角色拒绝、日志脱敏、幂等重放/冲突、CAS 并发、flags fail closed。
- 迁移测试：dry-run 零写、apply 后数据正确、断点续跑、第二次 no-op、冲突和人工清单。
- 兼容回归：旧订单/用户/权益 fixture 在新字段缺失时仍可读，现有 8 页调用的旧响应不破坏。
- 回滚只关闭 flags 和切回兼容旧入口；不删除新字段、集合、迁移版本或历史证据。
