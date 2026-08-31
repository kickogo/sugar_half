# Research: 整单退款 MVP 当前实现、复用边界与实施合同

- Query: 研究当前仓库的整单退款 MVP，定位现状、受影响文件、可复用支付模式，并冻结状态机、API、幂等、审计、角色、UI 与测试合同。
- Scope: mixed
- Date: 2026-08-30

## Findings

### 1. 结论与推荐范围

当前退款并未实现为真实退款：顾客点击“申请退款”只会经通用订单迁移把主履约状态改成遗留值 `REFUND_REQUESTED`，没有独立退款聚合、人工审核、微信退款外呼、回调/查单收敛、角色校验或退款审计。基础合同和迁移脚本已经要求把退款改成与主履约状态正交的 `refundStatus`，因此不能继续扩展现有 `operate/requestRefund` 分支。

本任务建议限定为：

1. 顾客对一张已支付订单发起一次整单退款申请；不做部分退款、自动审批、库存回滚、购物车恢复或返券。
2. 实现退款领域服务、显式测试适配器、微信支付 v3 退款申请/查单/通知解析，以及 staff/admin 审核、驳回、同一退款单重试的服务端接口。
3. 实现顾客订单详情页的申请和退款进度；运营端退款队列/审核页面属于 T04，本任务只提供其后端能力合同。
4. 生产参数缺失不阻塞编码，但 `FEATURE_REFUND_ENABLED=false` 时禁止新申请和新审批；既有退款的通知、查询、审计与收敛必须继续。
5. 真实 HTTPS 入口绑定、云上权限和小额真实退款验收属于 T13；本任务仍应交付可测试的纯处理器 `{ headers, rawBody }` 和生产配置校验。

父任务将 T03 标为 P0 且“现在即可编码”（`.trellis/tasks/08-28-audit-missing-page-features/implement.md:107-128`），但当前 child 仍为 `planning`/P2，且 PRD 的目标、需求和验收均是 TBD（`.trellis/tasks/08-30-whole-order-refund-mvp/task.json:6,10,22`；`prd.md:3-13`）。实现前应先用本报告补齐并批准 child PRD。

### 2. 当前行为与冲突

| 主题 | 当前证据 | 实施含义 |
|---|---|---|
| 退款占用主状态 | `core.js:12,164-181` 把 `requestRefund` 从 PAID/BAKING/READY_FOR_PICKUP/SHIPPING 迁到 `REFUND_REQUESTED`，并将其视作 terminal | 删除此领域路径；主状态保持原值，退款只写 `refundStatus` |
| FINISHED 不能申请 | `core.js:167,181` 未包含 FINISHED | 父合同明确 PAID 到 FINISHED 均可在售后窗口内申请（父 `implement.md:124`） |
| 通用 operate | `index.js:231-268,333-339` 只写订单状态历史/测试通知；`requestRefund` 与取消/测试推进共用 | 退款必须用专属命令和退款聚合，不能复用通用状态迁移 |
| 身份/权限不足 | `index.js:351-374` 直接取 OPENID；`advance` 仅靠测试环境保护；没有 role store | 顾客所有权与 staff/admin 审核均应使用共享可信 principal/role 解析器 |
| 订单未初始化退款状态 | `index.js:191-219` 创建订单没有 `refundStatus`；`publicOrder` 仅清理支付敏感字段（`:158-163`） | 新订单显式写 `NONE`；兼容读保留默认值；响应只给最小退款 DTO |
| 页面只是一个按钮 | `order-detail.js:3,29-34,62-78` 和 `order-detail.wxml:6-9` 仅显示遗留状态与通用“申请退款”按钮 | 改为申请确认/原因、金额、审核与处理进度、驳回/失败安全文案和刷新 |
| 订单列表仍认遗留状态 | `miniprogram/pages/orders/orders.js:3` | 若列表纳入范围，应显示正交退款徽标，而非改写主履约状态；是否纳入需定案 |
| 有占位 schema，无服务 | `refunds.schema.json:2-20` 描述仍写“不发起真实退款”，字段仅有 owner/order/request/externalRefundNo/amount/status/version/timestamps | schema 必须扩充并与索引 manifest 同步；现有集合不可直接承载完整证据 |
| 基础合同已经正交化 | `order.interface.ts:4-21` 定义六个退款状态；`compat.js:28` 默认 NONE；迁移 `foundation-v1.js:69-98` 把遗留状态恢复为原履约状态并置 REQUESTED | 新实现应服从基础合同，不再产生 `REFUND_REQUESTED` 主状态 |
| 旧单迁移有人工审查 | `foundation-v1.js:84-95` 无法恢复原状态时留下 `legacyStatusEvidence`/manual review | 实现不得把历史 `REFUND_REQUESTED` 解释为已退款成功 |

### 3. 可复用的支付模式

微信支付 T02 已经实现了本任务需要复用的结构，而不是重新造一套松散外呼：

- 集中配置与失败关闭：`payment/config.js:54-120` 区分新支付与既有事实收敛，生产模式只通过引用解析密钥并校验 HTTPS 通知地址。退款应复用商户号、AppID、商户私钥、平台公钥/APIv3 key 和响应验签逻辑，只增加退款开关与退款通知 URL。
- 确定性外部单号和先落库后外呼：`payment/service.js:89-178` 在事务中锁定订单并创建 attempt，再于事务外发起网络请求。退款审批也必须先把唯一退款聚合推进到 PROCESSING，固定 `out_refund_no`，随后外呼。
- “未知不是失败”：`payment/service.js:181-216,430-448` 将超时保留为可查询事实，并通过主动查询/通知共用收敛函数。退款申请受理、超时或客户端结果均不得直接显示 SUCCEEDED。
- 全量事实校验与单事务收敛：`payment/service.js:240-267,269-414` 校验交易号、商户、AppID、金额和币种，异常写安全事件；订单、attempt、销量、通知/outbox 只在同一事务中一次生效。退款也应校验商户、原支付单、退款单、金额和币种，共用一个 CAS 收敛入口。
- 原始通知验签解密：`payment/notify.js:24-44,83-116` 对原始 body、时间戳、证书/公钥签名和 AEAD 解密做边界校验，且不依赖客户端 OPENID。退款通知应保持相同纯处理器边界。
- 生产 adapter 与显式 test adapter 隔离：`payment/wechat-v3-adapter.js:50-142` 封装签名 HTTP 和响应验签；`payment/test-adapter.js:3-37` 才允许脚本化结果。退款测试不能连接生产数据库或生产商户。
- 客户端相信服务端事实：`miniprogram/services/payment.js:49-79` 无论 `wx.requestPayment` 成败都查服务端；`test/payment-pages.test.js:35-67` 固定了这一行为。退款页面也应只展示服务端 `refundStatus`。
- 现有支付事实可引用：支付确认把 `paymentAttemptId`、`paymentTransactionId` 写入订单（`payment/service.js:351-377`），退款不得信任客户端传入原交易号或金额。

### 4. 必须冻结的领域状态机

主履约状态仍为 `PAID | BAKING | READY_FOR_PICKUP | SHIPPING | FINISHED`；退款状态独立：

| from | 命令/事实 | to | 约束与副作用 |
|---|---|---|---|
| NONE | 顾客申请 | REQUESTED | 所有者、整单、已确认支付、允许的主状态、售后窗口、唯一订单退款；记录申请原因/时间，不调用微信 |
| REQUESTED | staff/admin 驳回 | REJECTED | 必须记录驳回原因和审核人哈希；恢复原主状态的履约能力 |
| REQUESTED | staff/admin 批准 | PROCESSING | 事务内锁订单/退款、固定 `out_refund_no` 和金额，再于事务外请求微信 |
| PROCESSING | 微信通知/查单 SUCCESS | SUCCEEDED | 只由验证后的提供方事实推进；永久禁止履约；副作用幂等一次 |
| PROCESSING | 微信 ABNORMAL/CLOSED 或明确失败 | FAILED | 保存安全的错误分类/提供方状态，保持履约暂停；映射细节需产品/运营定案 |
| FAILED | staff/admin 同单重试 | PROCESSING | 复用同一 `out_refund_no`、相同金额与参数；不得创建第二张退款单 |
| FAILED | 查单证明确未退款后关闭 | REJECTED 或独立关闭语义 | 必须有查单证据才可恢复履约；目标状态需在 PRD 冻结，父任务当前写“查询确认未退款后关闭” |

不可回退规则：`SUCCEEDED` 为财务终态，任何迟到 PROCESSING/FAILED/CLOSED 事件不得降级；重复、乱序和并发通知无重复副作用。`REQUESTED | PROCESSING | FAILED` 与履约推进互斥，`REJECTED` 恢复原主状态，`SUCCEEDED` 永久阻断（父 `implement.md:119-128`）。PENDING_PAY 的取消仍走原取消逻辑，不创建退款记录。

外部状态建议保留原值并单独映射：微信 `SUCCESS -> SUCCEEDED`；`PROCESSING` 保持 PROCESSING；`ABNORMAL/CLOSED` 进入 FAILED/manual review。不能只保存内部状态而丢失 `providerStatus`、查询/通知时间与证据摘要。

### 5. API、角色和响应合同

建议以专属动作替换现有通用退款迁移；最终 action 名可调整，但职责不可合并：

| 能力 | 调用者 | 最小请求 | 最小响应/约束 |
|---|---|---|---|
| `refund.request` | customer | `{ orderId, requestId, reason? }` | 所有权校验；服务端读取订单/支付金额；返回脱敏退款 DTO 与 `idempotentReplay` |
| `refund.query` 或订单 detail 内嵌 | owner | `{ orderId }` 或 `{ refundId }` | 仅本人；不返回 OPENID、商户内部错误、原始提供方载荷或密钥信息 |
| `refund.review/approve` | staff/admin | `{ refundId, requestId, expectedVersion }` | 可信角色、CAS；事务落 PROCESSING 后外呼；“已受理”仍返回 PROCESSING |
| `refund.reject` | staff/admin | `{ refundId, requestId, expectedVersion, reason }` | 驳回原因必填与否需定案，建议必填；写不可变审核证据 |
| `refund.retry` | staff/admin | `{ refundId, requestId, expectedVersion }` | 仅 FAILED；相同 `out_refund_no` 和金额；先查后重试 |
| `refund.reconcile` | staff/admin/内部任务 | `{ refundId }` | 主动查微信并走统一收敛函数；不因 feature flag 关闭而禁用 |
| 退款通知纯处理器 | 微信 HTTP 入口 | `{ headers, rawBody }` | 不读取客户端身份；验签/解密/校验后按 `out_refund_no` 收敛；快速幂等响应 |

身份必须复用 `cloudfunctions/_shared/identity.js:6-39`：从 `cloud.getWXContext().OPENID` 获取身份，从受保护 role store 读取 `customer/staff/admin`，拒绝事件中的 `_openid/openid/OPENID/role/isAdmin`。customer 只能申请/查看自己的退款；staff/admin 可审核但不能靠客户端字段提升权限。T03 交付服务端审核 API，隐藏工作台及其 onLoad/onShow 撤权处理属于 T04（父 `implement.md:130-149`）。

错误响应遵循稳定 `{ success:false, code, errMsg }`，只暴露可行动文案；日志与响应均不得包含完整 OPENID、私钥/APIv3 key、原始回调、银行卡/收款账户或 SDK 栈。建议预先冻结错误码：`REFUND_DISABLED`、`REFUND_NOT_ELIGIBLE`、`REFUND_WINDOW_EXPIRED`、`REFUND_ALREADY_EXISTS`、`REFUND_STATE_CONFLICT`、`REFUND_FORBIDDEN`、`REFUND_PROVIDER_PENDING`、`REFUND_FACT_MISMATCH`、`REFUND_CONFIG_INVALID`。

### 6. 幂等、数据、审计与副作用合同

#### 幂等与并发

- 顾客申请和每个审核命令使用共享 `refund_operation` 域（`cloudfunctions/_shared/idempotency.js:6-9,77-104`）：同 owner/requestId/同 payload 重放原结果，不同 payload 冲突。
- 每订单只有一个退款聚合，依靠 `refunds.order_unique`；外部退款号唯一，且从订单/退款 ID 确定生成。审批失败或超时不得换号。
- 事务锁定订单与退款版本；审批事务提交 PROCESSING 后才外呼。微信返回“受理成功”只更新提供方请求证据，不更新为 SUCCEEDED。
- 网络超时保持 PROCESSING/UNKNOWN，优先用相同 `out_refund_no` 查单；明确需要重发时仍使用相同单号、金额和参数。
- 查询和通知必须调用同一个收敛函数，在一个事务中校验当前版本、提供方事实和终态单调性。履约推进也要检查退款暂停状态，防止 REQUESTED 与 advance 双赢。

#### 数据合同

现有 `refunds.schema.json:4-16` 不足。退款聚合至少要保存：`_id/_openid/orderId/requestId`、原支付 `paymentAttemptId/outTradeNo/transactionId/mchId`、`outRefundNo/refundId`、`amountCents/currency`、内部 status、providerStatus、申请原因、申请/审核/外呼/成功/失败时间、审核角色与 actorHash、驳回/失败安全分类、manualReview、version、createdAt/updatedAt。只存证据摘要，不存原始通知全文。

现有字段叫 `externalRefundNo`（`refunds.schema.json:10,19`；`foundation.indexes.json:18-20`），父/微信协议统一叫 `out_refund_no`。实现前必须选择一个 canonical JS 字段（建议 `outRefundNo`）并同时更新 schema、索引 manifest、迁移和代码；不能在两种命名间静默兼容写入。schema 与 `config/foundation.indexes.json` 的集合、索引名、字段顺序/方向、unique/sparse 必须完全一致（`.trellis/spec/backend/database-guidelines.md:80-92,113-119`）。

#### 审计与领域历史

共享审计工具只写 `actorHash/action/resourceType/resourceId/resultCode/createdAt`（`cloudfunctions/_shared/audit.js:10-27`；`audit_events.schema.json:2-9`），无法表达退款的 from/to、原因、版本、提供方证据和人工审查。二选一并在 PRD 冻结：

1. 扩展不可变 `audit_events` schema/manifest，使其支持脱敏 metadata；或
2. 在 refunds 中保存不可变 `history[]`/独立 refund_events 集合，同时用 audit_events 记录最小运营动作。

无论选择哪种，都要审计申请、批准、驳回、重试、外呼结果、通知/查单收敛、事实不匹配和 feature-flag 拒绝。actor 只存哈希；提供方异常写安全事件，不记录原始载荷。

#### 副作用

- 申请、审批、处理、失败和驳回都不回滚 `goods.buyCount`、不恢复购物车、不返券。
- SUCCEEDED 也不回滚销量/购物车、不返券；只发一个确定性 `order_refund:<orderId>` 领域事件/积分钩子。
- 当前积分退款能力属于 T08；若不存在原 `order_award` 流水，本任务只记录可审计 no-op，不凭空扣积分。`score_ledgers` 的 `(sourceType, sourceId)` 唯一索引可支撑后续一次性冲正（`config/score_ledgers.schema.json:5-10`）。
- 通知使用确定性 outbox ID/唯一键（`cloudfunctions/_shared/outbox.js:6-21`；`outbox.schema.json:6-11`），业务事务不等待第三方发送。

### 7. 顾客 UI 合同

`miniprogram/pages/order-detail/**` 是 T03 的前端范围：

- `NONE` 且服务器返回可申请能力时显示“申请整单退款”；确认弹层明确退款金额、整单含义和不返券规则，原因字段按最终 PRD 限制。
- `REQUESTED` 显示已提交/待审核；`PROCESSING` 显示处理中且注明受理不等于到账；`SUCCEEDED` 显示成功时间/金额；`REJECTED` 显示安全的驳回原因及主履约仍有效；`FAILED` 显示人工处理中/联系商家，不向顾客暴露 provider error。
- `operating` 阻止重复提交，按钮触控区域约 44px；远程区域有 loading/data/empty/error 与重试，`onShow` 重查服务端事实（`.trellis/spec/frontend/state-management.md:5-23`；`quality-guidelines.md:9,24`）。
- 页面不得根据一次申请 HTTP 200 自行推断状态；提交后使用服务器 DTO，回到页面时刷新。迟到请求不得覆盖新状态。
- 列表页是否加退款徽标未在父 T03 范围中明确；建议若纳入，只额外展示 `refundStatus`，不要替换主履约状态文本。

### 8. 最小自动化验收矩阵

服务端测试至少覆盖：

1. PENDING_PAY 取消仍不创建退款；PAID/BAKING/READY_FOR_PICKUP/SHIPPING/FINISHED 在窗口内可申请，其他状态/窗口边界拒绝。
2. 本人、他人订单、伪造 OPENID/role/isAdmin；customer 不能审核，staff/admin 才能批准/驳回/重试。
3. 同 requestId 同 payload 重放、不同 payload 冲突、不同 requestId 仍只有一个订单退款；CAS 陈旧版本失败。
4. REQUESTED/PROCESSING/FAILED 与履约 advance 并发只能有一个合法结果；REJECTED 恢复；SUCCEEDED 永久阻断。
5. 批准先持久化 PROCESSING 再外呼；HTTP 受理不成功；超时/未知保留同一退款单；重试复用同一 `out_refund_no`。
6. 微信请求签名、响应验签、原始通知验签/时间窗/AEAD 解密；商户、原交易号、退款单号、金额、总额、币种任一不符均无业务副作用并写安全事件。
7. 查询与通知重复、乱序、并发只收敛一次；SUCCEEDED 不降级；ABNORMAL/CLOSED 的映射和人工关闭需按最终 PRD断言。
8. 驳回原因/审核审计；FAILED 只有查单证明确未退款才可关闭/恢复。
9. `FEATURE_REFUND_ENABLED=false` 阻止新申请/批准，但不阻止既有 query/notify/reconcile/audit；配置缺失/畸形失败关闭。
10. SUCCEEDED 不修改 buyCount/购物车/券；积分原奖流水不存在时只有一次可审计 no-op/outbox。
11. 遗留 `REFUND_REQUESTED` 迁移不变成退款成功；无法恢复主状态的记录进入 manual review。
12. schema/manifest 双向完全一致；测试只用 memory/test adapter，不读生产秘密、不写生产库。

页面测试至少覆盖：资格按钮、确认/原因、重复点击、每个退款状态文案、失败重试、onShow 刷新、旧请求不覆盖新状态，以及不把“申请受理”显示成“退款成功”。现有支付测试已经提供可仿照的高价值夹具：配置失败关闭（`payment.test.js:96-164`）、纯通知处理器（`:278-329`）、超时后查单（`:333-348`）、flag 关闭仍收敛（`:350-363`）、通知/查询竞态（`:439-458`）、事实不符无副作用（`:460-491`）和终态不回退（`:494-508`）。

## Files Found

### 当前退款和订单入口

- `cloudfunctions/orderService/core.js` — 当前遗留主状态退款迁移、allowedActions 与 capability 基础。
- `cloudfunctions/orderService/index.js` — 订单创建/详情/operate 路由；当前没有专属退款服务或角色审核入口。
- `miniprogram/pages/order-detail/order-detail.js` — 顾客订单详情派生状态与通用操作。
- `miniprogram/pages/order-detail/order-detail.wxml` — 当前只有裸“申请退款”按钮。
- `miniprogram/pages/orders/orders.js` — 订单列表仍包含遗留 `REFUND_REQUESTED` 文案。
- `cloudfunctions/orderService/test/core.test.js` — 当前测试仍断言旧主状态退款，实施时必须改写。

### 数据、兼容和基础设施

- `config/refunds.schema.json` — 占位退款集合，字段/描述不足。
- `config/orders.schema.json`、`config/order.interface.ts` — 已声明正交退款字段，但主状态类型仍保留遗留值。
- `config/foundation.indexes.json` — refunds 的订单唯一、外部单号唯一和 owner 分页索引。
- `scripts/migrations/foundation-v1.js` — 遗留退款状态兼容迁移与人工审查策略。
- `cloudfunctions/_shared/{compat,identity,idempotency,audit,outbox}.js` — 默认值、可信身份/角色、退款幂等域、最小审计和确定性 outbox。
- `config/{audit_events,outbox,score_ledgers}.schema.json` — 审计、通知和后续积分冲正约束。
- `config/cloudbase.production.env.example` — 已有 `WECHAT_REFUND_NOTIFY_URL` 和默认关闭的 `FEATURE_REFUND_ENABLED`，但没有售后窗口配置。

### 可复用支付实现

- `cloudfunctions/orderService/payment/{config,service,notify,wechat-v3-adapter,test-adapter}.js` — 配置、确定性 attempt、外呼/查单/回调共用收敛与测试隔离。
- `config/payment_attempts.schema.json` — 可引用的原支付事实结构。
- `cloudfunctions/orderService/test/payment.test.js` — 支付验签、超时、竞态、事实不匹配和 flag 语义测试模式。
- `miniprogram/services/payment.js`、`test/payment-pages.test.js` — 客户端永远向服务器查询权威结果的模式。

### Trellis 上下文

- `.trellis/tasks/08-28-audit-missing-page-features/implement.md:107-149` — T03/T04 的范围、验收与回滚边界。
- `.trellis/tasks/08-28-audit-missing-page-features/research/refund-cancellation-mvp.md:34-96` — 正交状态、资格、副作用和 14 项验收基线；其中“支付尚未实现”的旧判断已过时。
- `.trellis/tasks/archive/2026-08/08-29-wechat-payment-adapter/design.md:32-52,154-187` — 纯 HTTP 处理器、模块化支付适配器、测试与风险模式。

## Code Patterns

- `cloudfunctions/orderService/payment/service.js:117-178` — 在事务中先保留唯一 provider attempt，网络调用在事务外执行。
- `cloudfunctions/orderService/payment/service.js:240-267,269-414` — 提供方事实全量比对、安全事件和一次性事务收敛。
- `cloudfunctions/orderService/payment/service.js:430-448` — 主动查询和通知按外部单号共用收敛函数。
- `cloudfunctions/orderService/payment/notify.js:83-116` — 使用原始 body 验签、解密后才进入领域服务。
- `cloudfunctions/_shared/identity.js:6-39` — 客户端身份字段一律不可信，角色来自 role store。
- `cloudfunctions/_shared/idempotency.js:77-104` — acquire/replay/conflict/wait/effect 的统一幂等执行模式。
- `cloudfunctions/_shared/outbox.js:6-21` — 由事件类型、聚合 ID、幂等键生成确定性通知事件。
- `scripts/migrations/foundation-v1.js:72-98` — 旧主状态退款迁移为正交退款并隔离无证据记录。

## External References

- [微信支付：申请退款 API](https://pay.wechatpay.cn/doc/v3/merchant/4013071036) — `POST /v3/refund/domestic/refunds`；`out_refund_no` 商户侧唯一；失败重试使用同一退款单号；接口成功只表示受理，最终结果以通知或查单为准；退款金额/订单金额为整数最小货币单位。
- [微信支付：查询单笔退款 API](https://pay.wechatpay.cn/doc/v3/merchant/4012791863) — 使用 `GET /v3/refund/domestic/refunds/{out_refund_no}` 主动收敛，并按官方建议退避查单、避免高频轮询。
- [微信支付：退款结果通知](https://pay.wechatpay.cn/doc/v3/merchant/4012791865) — 通知事件覆盖 SUCCESS/ABNORMAL/CLOSED；资源使用 `AEAD_AES_256_GCM` 加密，解密事实包含商户订单、微信交易、商户退款单、微信退款单、退款状态和金额。

## Related Specs

- `.trellis/spec/backend/order-fulfillment.md:63-112` — 服务器拥有财务状态；provider fact 验证、稳定外部键、单一活动 attempt、单调终态、统一事务收敛、脱敏 DTO 和 fail-closed 配置。
- `.trellis/spec/backend/database-guidelines.md:71-119` — schema/manifest 完全一致、CAS、未知状态进入人工审查、可信角色、默认关闭 feature flag 和 memory/test adapter 约束。
- `.trellis/spec/backend/error-handling.md:5-17` — 稳定安全错误，不泄露 SDK 栈/OPENID/支付参数。
- `.trellis/spec/backend/logging-guidelines.md:12-17` — 只记录请求 ID、状态和错误分类；禁止完整事件、原始身份和秘密。
- `.trellis/spec/frontend/state-management.md:5-23` — 云端为跨页事实来源，onShow 刷新，远程区域四态与可重试。
- `.trellis/spec/frontend/quality-guidelines.md:5-24` — 可访问状态、约 44px 触控、loading、网络失败和重复点击验证。

## Caveats / Not Found

1. 没有发现售后窗口配置。必须决定窗口长度、起算点（支付时间还是完成时间）、时区和边界包含关系，并新增唯一配置名；生产缺失时应失败关闭，而非任意默认。
2. 没有冻结顾客申请原因是否必填、选项/自由文本和长度；微信接口允许可选 reason 且有长度限制，但产品可以更严格。驳回原因建议必填。
3. `ABNORMAL/CLOSED` 如何映射 FAILED/manual review，以及“查单确认未退款后关闭”最终落 REJECTED 还是新增终态，尚未定案。
4. `externalRefundNo` 与 `outRefundNo` 命名冲突尚未解决；需连同 schema/manifest/迁移/API 一次冻结。
5. 当前 audit schema 太窄，不能满足完整退款状态/审核/证据审计；必须扩展或增加不可变 refund history。
6. 顾客订单列表退款徽标是否属于 T03 未写清；运营退款 UI 明确属于 T04，不能在本任务扩展成完整后台。
7. 生产商户退款权限、真实密钥引用、退款 HTTPS 通知地址和真实小额验收仍是 T13 外部输入；代码完成时生产 flag 必须保持 false。
8. 微信申请退款“受理成功”并非退款成功；任何把 2xx 直接映射 SUCCEEDED 的实现都会产生财务假事实。
9. 父退款研究中“支付事实尚未实现”的叙述已过时；当前应直接引用已落地的 `payment_attempts`/订单支付事实，而不是再造 payment stub。
