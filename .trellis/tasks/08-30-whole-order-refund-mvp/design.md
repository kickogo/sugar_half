# Technical Design

## 1. Architecture

在 `cloudfunctions/orderService/refund/` 新增独立退款领域模块，不扩展旧 `operate/requestRefund` 主状态迁移。复用 T02 payment 的 API v3 签名、响应验签、证书/API v3 key 引用解析、配置失败关闭、事务后外呼、test adapter 与通知解密模式。

建议模块：

- `config.js`：退款开关、模式、通知 URL、售后天数和支付公共凭据。
- `service.js`：申请、审核、驳回、重试、主动查询、提供方事实统一收敛。
- `wechat-v3-adapter.js` / `test-adapter.js`：生产与测试提供方边界。
- `notify.js`：接收 `{ headers, rawBody }`，验签、解密、规范化后调用统一收敛函数。
- `public-dto.js`：顾客与员工响应脱敏。

`orderService/index.js` 仅负责 action 路由、可信 principal 注入和稳定错误映射。T13 再把通知纯处理器挂到真实 HTTPS 入口。

## 2. Data Model

### orders

- 新订单显式写 `refundStatus: "NONE"`、`refundId: null`。
- 主状态只保留履约状态；兼容读取旧值，但新代码不再产生 `REFUND_REQUESTED`。
- 履约推进在同一事务检查退款状态。

### refunds

每订单一条聚合，核心字段：

- ownership：`_openid/orderId`
- original payment facts：`paymentAttemptId/outTradeNo/transactionId/mchId`
- provider identity：`outRefundNo/providerRefundId/providerStatus`
- money：`amountCents/totalCents/currency`
- lifecycle：`status/version/manualReview`
- request/review：`requestId/requestReason/requestedAt/reviewerActorHash/reviewerRole/reviewedAt/rejectReason`
- provider timestamps：`submittedAt/succeededAt/failedAt/lastQueriedAt`
- evidence：追加式脱敏 `history[]`
- `createdAt/updatedAt`

索引：

- `order_unique`: `orderId ASC`, unique
- `out_refund_no_unique`: `outRefundNo ASC`, unique + sparse
- `owner_created_id`: `_openid ASC, createdAt DESC, _id DESC`
- `status_updated_id`: `status ASC, updatedAt DESC, _id DESC`

schema 与 `config/foundation.indexes.json` 必须同批更新。

### Audit

`history[]` 记录 from/to、action、actorHash、requestId、resultCode、providerStatus、evidenceHash、createdAt，不存原始载荷；`audit_events` 记录最小跨域动作。所有副作用在退款事务内以确定性事件键写 outbox。

## 3. API Contracts

顾客：

- `refund.request { orderId, requestId, reason? }`
- `refund.detail { orderId }`

员工（staff/admin）：

- `refund.staffList { status?, cursor?, limit? }`
- `refund.review { refundId, decision: "approve"|"reject", requestId, expectedVersion, reason? }`
- `refund.retry { refundId, requestId, expectedVersion }`
- `refund.query { refundId }`

员工列表游标为 `{ updatedAt, _id }`，稳定排序 `updatedAt DESC, _id DESC`；limit 有上限。所有角色来自服务端 role store，拒绝事件中的 `role/isAdmin/openid`。

顾客 DTO 只含 `refundId/status/amountCents/currency/requestReason/safeRejectReason/requestedAt/reviewedAt/succeededAt/updatedAt/canRequest`。员工 DTO 可增加脱敏 providerStatus、manualReview、version 与安全错误分类，但仍不返回原始通知和秘密。

## 4. State and Fulfillment Matrix

| Refund state | Fulfillment | Allowed refund command |
|---|---|---|
| NONE | 正常 | owner request |
| REQUESTED | 暂停 | staff approve/reject |
| PROCESSING | 暂停 | provider notify/query |
| FAILED | 暂停 | staff query/retry |
| REJECTED | 恢复 | none |
| SUCCEEDED | 永久阻断 | none |

`SUCCEEDED` 单调不可逆。通知/查单的 SUCCESS 收敛一次；ABNORMAL/CLOSED 仅能把 PROCESSING 置为 FAILED。未知或网络异常保持 PROCESSING。

## 5. Provider Boundary

适配器合同：

- `createWholeRefund({ outTradeNo, transactionId, outRefundNo, amountCents, totalCents, currency, reason, notifyUrl })`
- `queryByOutRefundNo(outRefundNo)`

生产适配器调用：

- `POST /v3/refund/domestic/refunds`
- `GET /v3/refund/domestic/refunds/{out_refund_no}`

申请响应只更新提交证据，不直接成功。通知处理器复用 payment 的时间窗、证书序列、RSA 验签和 AEAD_AES_256_GCM 解密边界，并在进入领域层前规范化字段。

配置：

- `FEATURE_REFUND_ENABLED`
- `WECHAT_REFUND_MODE=test|production`
- `WECHAT_REFUND_NOTIFY_URL`
- `REFUND_AFTER_SALES_DAYS`
- 复用 T02 的 AppID、mchId、商户私钥、平台证书和 API v3 key 引用。

production 配置不完整时禁止新申请/审批，绝不回退 test adapter；既有退款查询、通知和审计仍可运行。

## 6. Transactions, Idempotency, Concurrency

1. 申请事务读取订单与支付事实，校验 owner/窗口/状态，创建唯一退款聚合并回写订单 `refundId/refundStatus`。
2. 审核事务 CAS 更新 REQUESTED 为 PROCESSING、固定 `outRefundNo` 和审核证据；提交后外呼。
3. 重试先查单；只有明确未成功且聚合仍 FAILED 才用同一退款号重发。
4. 查单与通知调用同一个 `convergeProviderFact`，在事务内全量核对事实、检查版本和终态单调性。
5. 幂等域区分 customer request、review、retry；同 principal/requestId/同 payload 重放，不同 payload 冲突。

## 7. Customer Page

`order-detail` 以服务端 `refundStatus/refund` 为唯一事实源：

- NONE + canRequest：申请整单退款，弹层显示服务器金额和不返券说明。
- REQUESTED：已提交，待审核。
- PROCESSING：处理中，受理不等于到账。
- SUCCEEDED：展示退款金额和成功时间。
- REJECTED：展示安全驳回原因，主订单仍有效。
- FAILED：展示人工处理中/联系商家，不暴露 provider error。

提交期间禁用按钮；onShow 刷新；远程区域具备 loading/data/error 与重试；旧请求响应不得覆盖新页面状态。

## 8. Error Contract

稳定错误码：

- `REFUND_DISABLED`
- `REFUND_NOT_ELIGIBLE`
- `REFUND_WINDOW_EXPIRED`
- `REFUND_ALREADY_EXISTS`
- `REFUND_STATE_CONFLICT`
- `REFUND_FORBIDDEN`
- `REFUND_PROVIDER_PENDING`
- `REFUND_FACT_MISMATCH`
- `REFUND_CONFIG_INVALID`

对外只返回可行动文案；提供方错误、SDK 堆栈和敏感字段仅映射为安全分类。

## 9. Migration and Rollback

- 更新 foundation dry-run 迁移以兼容字段命名和退款聚合；只输出计划，不直接写生产。
- 遗留 `REFUND_REQUESTED` 恢复可证明的原主状态并设 REQUESTED；证据不足标记 manualReview。
- 回滚时关闭 `FEATURE_REFUND_ENABLED`，阻止新申请/审批，但保留通知、查询和既有事实收敛。
