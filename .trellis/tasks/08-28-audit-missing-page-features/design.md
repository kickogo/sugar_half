# 技术设计：补齐未开发页面功能

## 1. 架构与边界

采用“薄页面 + 领域云函数 + 适配器 + outbox”的结构，分三批上线但共享一套冻结合同。

- 客户端只提交用户意图和幂等请求号；不提交可信价格、OPENID、角色或目标状态。
- `orderService` 负责订单读写、服务端重算、主状态机及优惠/地址快照；真实支付和退款分别进入独立适配层，微信回调入口只校验、归一化事件并调用领域服务。
- `benefitService` 负责会员权益兑换、券预占/释放/核销；积分发放、撤销和债务通过不可变 ledger 执行。
- 新增独立地址、账户、公开内容和经营工作台页面，避免继续扩大 `cart.js`、`my.js` 和 `order-detail.js`。
- staff/admin UI 只是能力展示；所有授权在云函数内使用 `getWXContext().OPENID` 查询角色后判定。

| 领域 | 服务职责 | 客户端页面 |
|---|---|---|
| 订单 | 结算重算、状态机、订单查询、履约 | checkout、orders、order-detail、staff/orders |
| 支付退款 | 预支付、回调、查询对账、整单退款 | order-detail、staff/refunds |
| 会员积分权益 | 开会员、ledger、债务、兑换、预占、线上/线下核销 | scores、my、staff/redeem |
| 地址账户 | 地址 CRUD、个人资料白名单、注销申请 | addresses、profile、settings |
| 固定内容 | 公共配置、须知、证照发布读取 | index/my、notice、licenses、admin/content |

## 2. 数据合同

所有金额为整数分，时间为服务端毫秒时间戳；新增字段均可选并提供旧数据默认值。

### orders（加法扩展）

- `subtotalCents`、`discountCents`、`deliveryFeeCents`、`totalPriceCents`
- `benefitSnapshot?: { benefitId, ruleVersion, usageRule, discountCents }`
- `addressSnapshot?`、`routeSnapshot?`、`storeSnapshot`、`scheduleSlot`
- `refundStatus: NONE|REQUESTED|PROCESSING|SUCCEEDED|REJECTED|FAILED`
- `refundId?`、`paymentTransactionId?`、`paidAt?`、`finishedAt?`
- 主状态不再写 `REFUND_REQUESTED`；迁移时将旧记录映射为原业务状态 + `refundStatus=REQUESTED`。

### refunds（新集合）

- 每订单最多一个聚合：`orderId` 唯一、`outRefundNo` 唯一、`amountCents`、`status`、`requestReasonCode`、`reviewedByHash`、`wechatRefundId?`、时间戳。
- 回调事件按微信事件/退款 ID 唯一；失败重试复用 `outRefundNo`。

### benefits（扩展）

- 状态增加 `RESERVED`；字段增加 `usageRule`、`ruleVersion`、`reservedOrderId?`、`reservedUntil?`、`usedChannel?`、`posReceiptNo?`。
- `usageRule` 仅使用结构化字段：类型、门槛分、折扣/固定减免、适用 goodsId/spec、最大折扣等；不解析标题。
- 保留 `_openid ASC, createdAt DESC, _id DESC` 的 `owner_created_id` 复合索引；另加订单预占、POS 小票幂等所需唯一约束或确定性文档 ID。

### users / score_ledgers / addresses / roles

- `users` 增加 `memberStatus`、`openedAt`、`pointsDebt`、`nickname?`、`avatarFileId?`。
- `score_ledgers` 使用确定性 ID：`order_award:<orderId>`、`order_refund:<orderId>`；保存变化量、余额/债务结果和来源。
- `addresses` 按 OPENID 所有权隔离，最多 10 条；默认地址变更在事务中保证至多一个。订单永不引用可变地址记录作为履约依据。
- `roles`（或 users 中受保护的 role 字段）只允许服务端管理员变更；旧 `isAdmin` 仅用于一次迁移，不参与长期授权。

### public_config / notices / licenses / audit_logs / outbox

- 公共配置保存营业时间、客服号码、售后期、门店信息和 feature flags；号码无效则不下发。
- 须知为版本化结构化段落；证照只保存已审核云文件、主体、状态和更新时间。
- `audit_logs` 与 `security_events` 只保存脱敏操作者哈希、动作、资源 ID、结果码和时间。
- `outbox` 使用确定性事件 ID，记录消息类型、聚合 ID、状态、尝试次数和下次重试时间，不保存不必要的敏感原文。

## 3. 关键数据流

### 支付

1. 客户端请求服务端创建或读取待支付订单。
2. 服务端按 goods、规格、配送规则及已预占券重新计价，生成预支付参数。
3. 客户端调用 `wx.requestPayment`；客户端成功回调只触发刷新，不直接标记已支付。
4. 微信回调验签解密并校验商户、用户、订单、金额，幂等写支付事件并将订单推进为 PAID，同时 `RESERVED → USED`、写通知 outbox。
5. 超时或不明确结果由查询任务对账；只有确定失败或关闭才释放券。

### 整单退款

1. 顾客幂等创建退款申请，校验所有权、售后期和唯一退款聚合；订单 `refundStatus=REQUESTED`。
2. staff/admin 拒绝后回到可履约状态；批准后置 PROCESSING 并调用退款适配器。
3. 微信回调或主动查询权威更新 SUCCEEDED/FAILED；失败重试复用退款号。
4. SUCCEEDED 时用确定性 ledger 撤销原订单积分；不足部分进入 `pointsDebt`。券不返还，订单主状态保留以便审计。

### 权益线上使用与线下核销

1. 结算预览服务端校验券所有权、有效期、债务、规则和互斥，返回权威优惠。
2. 创建订单事务 CAS 将 ACTIVE 券置 RESERVED 并绑定订单；重复请求返回同一结果。
3. 支付成功 USED；取消、超时或确定失败释放为 ACTIVE 或 EXPIRED。
4. 线下先 inspect 返回可核销范围及服务端报价；confirm 重新校验，使用 POS 小票幂等键原子置 USED。RESERVED、USED 或过期券拒绝。

### 地址、内容和经营操作

- 地址导入仅作为客户端显式预填；保存、默认切换和读取均经 OPENID 服务端过滤；创建订单复制快照。
- 公共配置读取失败时页面使用安全降级：客服官方入口保留，非法电话隐藏，交易能力按 flag 关闭。
- staff 页面每次显示都刷新 capabilities；经营操作服务端再次校验角色、状态机和幂等键，成功/拒绝分别写审计/安全事件。

## 4. 外部适配器与失败策略

- `PaymentAdapter`、`RefundAdapter`、`RouteAdapter`、`SubscribeMessageAdapter` 暴露统一领域结果码；测试适配器只能在受控开发环境启用。
- production 未配置真实适配器或凭据时对应 capability 为 false，服务端拒绝操作；不回退到测试支付、测试距离或“仅记录通知”。
- 网络超时一律视为结果未知，不提前释放券、不重复生成退款号；由幂等查询或回调收敛。
- 告警关注回调校验失败、outbox 多次失败、长期 PROCESSING、券长时间 RESERVED、积分 ledger 不平衡和越权高频事件。

## 5. 兼容迁移

1. 先部署读取兼容：缺少 `refundStatus` 视为 NONE，旧积分和权益字段归一化读取。
2. 创建新集合和索引，回填券 `usageRule/ruleVersion`、用户会员/债务默认值、订单退款字段。
3. 将 `orders.status=REFUND_REQUESTED` 迁移为原履约状态（优先从状态历史恢复；无法确定时不得臆设为 `PAID` 或退款成功，须保留待人工复核标记并暂停履约）+ `refundStatus=REQUESTED`，输出差异报告。
4. 迁移现有六种积分商品，图片路径保持兼容；逐条校验门槛、库存和积分价格。
5. 先开启员工内部能力，再灰度顾客支付、券和退款；每阶段保留只读旧路径直到观测稳定。

## 6. 关键取舍

- 退款状态与订单主状态正交，避免退款失败导致履约状态丢失。
- P0 只做整单人工审核退款，不做部分退款，降低金额分摊和券返还复杂度。
- 固定配置和证照发布使用受限结构，不建设通用 CMS。
- 当前无库存/产能预占，因此取消/退款资源释放只记审计 no-op，不伪造库存恢复或销量回滚。
- 已支付退款不返券；积分严格依据 order_award ledger 撤销，杜绝按当前订单金额猜测。

## 7. 安全、隐私与可观测性

- 回调先验签/解密后处理；敏感比较使用服务端数据，拒绝客户端传入 OPENID、role、amount 和 status。
- 日志采用 requestId、orderId、refundId、错误码等结构化字段；OPENID 和操作者哈希化，手机号和地址不落日志。
- 所有高风险写操作支持幂等重放测试、并发 CAS 测试和越权测试。
- 对支付、退款、积分、券、outbox 提供按聚合 ID 的脱敏追踪与对账，不暴露第三方原始载荷。

## 8. 回滚方案

- 每个外部能力与 P0/P1/P2 均由服务端 feature flag 控制；关 flag 后保留查询和对账，不删除数据。
- 数据变更为加法；旧字段至少保留一个稳定发布周期。回滚代码不回滚已确认的支付、退款、券和积分事实。
- 发现异常时先关闭新建支付、退款或兑换入口，再完成在途回调和对账；RESERVED 券由安全释放任务按权威支付状态处理。
