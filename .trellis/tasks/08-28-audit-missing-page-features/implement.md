# 实施任务板：补齐未开发页面功能

## 2026-12-28 本地复核

- 已归档的关联子任务覆盖 T01–04、T07、T11 和 T12。本次补齐 [T12 个人资料与账号设置](../archive/2026-09/09-04-profile-account-settings/task.json) 的父任务记录。
- 父任务继续跟踪 T05 配送配置与失败处理、T06 订阅通知、T08–10 会员积分和优惠券，以及 T13–14 真实联调与整体验收。当前仓库的测试结果不能确认新环境已达到这些条件。

## 1. 使用方式

- Parent task：`08-28-audit-missing-page-features`
- 交付策略：保留一个总 PRD，子任务按 P0 → P1 → P2 合入；每个 child 都必须独立通过验收后再回到 parent 做阶段集成。
- 本文中的 child slug 是建议值。创建 child task 时使用 `{parent}/children/{slug}`（或 Trellis 当前版本的等价 parent/child 关联），child PRD 只能细化对应条目，不得扩大总 PRD。
- “现在即可编码”表示不需要真实商户密钥、地图 Key 或消息模板即可用适配器、注入配置和受控测试完成开发验收。
- “待外部参数”只表示生产联调/开 flag 尚不可完成，不得用来阻塞接口、状态机、UI、测试适配器、配置校验和失败关闭的编码。
- 不在任何 task 文档、Git、日志或聊天中填写真实密钥；生产参数结构以 `config/cloudbase.production.env.example` 和 `config/生产外部配置填写说明.md` 为唯一基准。

## 2. Parent / child 映射

| ID | 建议 child slug | 阶段 | 交付主题 | 可开始状态 |
| --- | --- | --- | --- | --- |
| T01 | `foundation-contracts-migrations` | P0 前置 | 跨阶段合同、schema、角色、幂等、审计、outbox 地基 | 现在即可编码 |
| T02 | `wechat-payment-adapter` | P0 | 真实支付适配器、回调/查询、`wx.requestPayment` | 现在即可编码；生产联调待支付参数 |
| T03 | `refund-state-machine-adapter` | P0 | 正交退款、整单人工审核、回调/查询/积分钩子 | 现在即可编码；生产联调待支付退款参数 |
| T04 | `staff-fulfillment-workbench` | P0 | capability、隐藏工作台、履约与退款操作 | T01 后即可；退款 UI 对接 T03 |
| T05 | `production-route-store-config` | P0 | 腾讯路线、门店公开配置、失败关闭 | 现在即可编码；真实路线联调待地图与门店参数 |
| T06 | `subscription-outbox` | P0 | 订阅授权、outbox 发送/重试/去重 | T01 后即可；真消息联调待模板 ID |
| T07 | `customer-content-compliance` | P0 | 客服、下单须知、经营证照固定内容与发布 | T01 后即可；真实公示待门店资料/证照 |
| T08 | `membership-points-ledger` | P1 | 幂等开卡、完成发分、退款冲正、pointsDebt | T01 后可开发；完整退款联测依赖 T03 |
| T09 | `benefit-reservation-online` | P1 | 六种券规则、RESERVED、线上结算/支付闭环 | T01 后可开发；支付收敛联测依赖 T02 |
| T10 | `benefit-offline-redemption` | P1 | inspect/confirm 两阶段核销与工作台 UI | 依赖 T04、T09 |
| T11 | `address-book-checkout` | P1 | 地址簿、微信导入、结算选择、不可变快照 | T01 后即可编码 |
| T12 | `profile-settings-ui-cleanup` | P2 | 资料、设置、注销申请、假数据/死入口清理 | T07/T08/T11 路由稳定后 |
| T13 | `production-external-integration` | P0 上线门 | 真实支付/退款/地图/订阅配置与小额验收 | 代码门完成后；待用户外部参数 |
| T14 | `cross-phase-release-gate` | Parent 集成 | 全量迁移、回归、真机、观测、灰度与回滚门禁 | 各阶段 child 完成后 |

## 3. 关键路径与并行批次

### 关键路径

`T01 → T02 → T03 → T04 → T13 → T14(P0)`

这条路径确保金额/权限/幂等合同先冻结，支付事实可被退款引用，退款暂停规则可被工作台执行，最后才进入真实环境联调。

P1 的两条关键支路为：

- `T01 → T08 → T14(P1)`
- `T01 → T09 → T10 → T14(P1)`

地址支路为 `T01 → T11 → T14(P1)`，可与会员/权益并行。

P2 关键路径为 `T07 + T08 + T11 → T12 → T14(P2)`，避免资料页、菜单和公共内容在依赖路由尚未稳定时反复返工。

### 建议并行批次

| 批次 | 可并行任务 | 合流条件 |
| --- | --- | --- |
| Batch A | T01 | 合同、schema、feature flags、幂等/审计工具评审通过 |
| Batch B | T02、T05、T06、T07、T11 | 均基于 T01 冻结合同；不得各自创造金额、错误码、角色或配置命名 |
| Batch C | T03、T08、T09 | T03 使用 T02 支付事实；T08/T09 可先用领域事件/适配器测试替身 |
| Batch D | T04、T10 | T04 对接 T03；T10 对接 T04 能力入口和 T09 核销合同 |
| Batch E | T12、T13 | T12 做 P2 页面收口；T13 只做生产参数注入与真实联调 |
| Batch F | T14 | 汇总 parent，按 P0/P1/P2 分别执行最终门禁 |

## 4. 可直接分派的子任务

### T01 — 跨阶段合同与兼容迁移地基

- **优先级**：P0 / 必须最先
- **建议 child slug**：`foundation-contracts-migrations`
- **状态**：现在即可编码
- **依赖**：无
- **范围/主要文件或集合**：
  - `config/order.interface.ts`、`config/orders.schema.json`、`config/benefits.schema.json`、积分/用户相关 schema 与数据库说明
  - `cloudfunctions/_shared/**`（统一响应、错误码、幂等、鉴权、观测）
  - 逻辑集合：orders、refunds、benefits、users/roles、score_ledgers、addresses、outbox、operation_audit/security events、public content/config
  - 迁移脚本与 dry-run/差异报告；不直接删除旧字段
- **交付物**：
  1. 整数分、可信 OPENID、`customer/staff/admin`、统一响应/cursor、状态历史和独立幂等域合同。
  2. 加法 schema/索引与兼容读；orders 的退款字段/快照，benefits 的 `RESERVED`/规则版本，用户会员/债务默认值。
  3. 旧 `isAdmin`、旧 `REFUND_REQUESTED`、六种券规则迁移，含 dry-run、分页断点、重复执行和待人工清单。
  4. feature flags、不可变 `operation_audit`、安全事件与 outbox 基础库。
  5. 云函数依赖部署检查：每个函数自身 `package.json` 明确 `wx-server-sdk`，避免再次出现云端缺模块。
- **验收**：
  - 新字段缺失时旧订单/用户/权益仍可读，flags 全关时现有 8 页与已有接口不被破坏。
  - 并发/重复请求测试证明幂等工具和条件更新只有一次业务效果。
  - 历史 `REFUND_REQUESTED` 不被当作退款成功；无法恢复原履约证据的记录进入人工审查并暂停，不能臆设为已退款。
  - 角色只能由受保护服务端/控制台维护，客户端写 role/isAdmin 被拒绝。
  - 迁移报告可统计成功、跳过、冲突、待人工，第二次执行不重复改写。
- **回滚点**：关闭所有新 flags，保留加法字段/集合和旧兼容读；迁移只回滚读写入口，不删除原业务证据。

### T02 — 微信小程序支付适配器

- **优先级**：P0
- **建议 child slug**：`wechat-payment-adapter`
- **状态**：现在即可编码；真实小额支付待外部参数
- **依赖**：T01
- **范围/主要文件或集合**：
  - `cloudfunctions/orderService/**`、支付回调/查询入口、`payment_attempts` 或等价支付事实
  - `miniprogram/pages/checkout/**`、`miniprogram/pages/order-detail/**`
  - 配置读取严格使用模板中的 `WECHAT_PAY_MODE`、`WECHAT_PAY_MCH_ID`、`WECHAT_PAY_APP_ID`、`WECHAT_PAY_MCH_CERT_SERIAL_NO`、`WECHAT_PAY_MCH_PRIVATE_KEY_REF`、`WECHAT_PAY_API_V3_KEY_REF`、`WECHAT_PAY_VERIFY_MODE`、`WECHAT_PAY_PUBLIC_KEY_ID`、`WECHAT_PAY_PUBLIC_KEY_REF`、`WECHAT_PAY_NOTIFY_URL`、`FEATURE_PAYMENT_ENABLED`
- **交付物**：
  1. PaymentAdapter 生产/显式测试实现、集中配置校验、预支付、客户端 `wx.requestPayment`。
  2. 验签/解密回调与主动查询/对账；订单、AppID、商户、支付单和金额全核对。
  3. 支付结果未知 UI/状态与幂等支付副作用（订单、销量、outbox）。
- **验收**：
  - 测试适配器覆盖成功、失败、超时、重复/乱序回调和回调丢失；生产缺配置时稳定失败关闭，绝不回退测试成功。
  - 客户端成功回调只刷新，不直接把订单标记 PAID。
  - 伪造签名、解密失败、错 AppID/商户/订单/金额、重复回调不产生重复副作用。
  - 受控环境 E2E 可完成预支付→客户端调用→回调/查询收敛。
- **回滚点**：`FEATURE_PAYMENT_ENABLED=false` 禁止新建生产支付；保留回调/查询消费者处理在途订单，不回滚已确认支付事实。

### T03 — 正交退款状态机与微信退款适配器

- **优先级**：P0
- **建议 child slug**：`refund-state-machine-adapter`
- **状态**：现在即可编码；真实退款待外部参数
- **依赖**：T01、T02 的支付事实合同
- **范围/主要文件或集合**：
  - `cloudfunctions/orderService/core.js`、`cloudfunctions/orderService/index.js` 及测试
  - refunds 集合、orders 的 `refundStatus/refundRequestedFrom`、退款回调/主动查询
  - `miniprogram/pages/order-detail/**`；T04 将复用管理接口
  - 复用 T02 支付配置，并读取 `WECHAT_REFUND_NOTIFY_URL`、`FEATURE_REFUND_ENABLED`
- **交付物**：
  1. 主履约状态与 `NONE/REQUESTED/PROCESSING/SUCCEEDED/REJECTED/FAILED` 正交退款状态。
  2. 顾客一次整单申请、staff/admin 审核/驳回/同单重试、固定 `out_refund_no`。
  3. 退款回调验签解密、查询对账、履约暂停/恢复/永久阻断。
  4. 资源释放审计 no-op、券不返接口合同、仅按原 `order_award` 冲正积分的领域钩子。
- **验收**：
  - 覆盖 PENDING_PAY 取消、PAID 到 FINISHED 申请、售后配置、重复/越权申请、审核外呼失败、金额不符、重复/乱序回调、驳回恢复、FAILED 重试、查询确认未退款后关闭。
  - 审核事务先推进 PROCESSING 再外呼；外呼受理不显示 SUCCEEDED。
  - REQUESTED/PROCESSING/FAILED 与履约推进并发时只能有一个合法结果；SUCCEEDED 后永久拒绝履约。
  - 当前取消不改 `buyCount`、不静默恢复购物车；退款成功不返券，积分无原流水时记录 no-op。
- **回滚点**：`FEATURE_REFUND_ENABLED=false` 禁止新申请/审批，但回调、查询、审计和在途退款收敛继续运行。

### T04 — staff/admin 履约与退款工作台

- **优先级**：P0
- **建议 child slug**：`staff-fulfillment-workbench`
- **状态**：T01 后即可编码；退款页面最终联接 T03
- **依赖**：T01、T03；券核销标签页由 T10 后续接入
- **范围/主要文件或集合**：
  - 新增同一小程序内非 tabBar 隐藏工作台页面及路由
  - `miniprogram/pages/my/**` capability 入口
  - 运营订单/状态接口、角色读取、operation_audit/security events
  - `FEATURE_STAFF_ENABLED`
- **交付物**：
  1. capability 查询、onLoad/onShow 重查与撤权退出。
  2. 运营订单列表/详情、合法履约推进、退款队列/审核/驳回/重试。
  3. 顾客订单接口与运营接口分离，所有成功动作幂等审计，越权/非法转换写安全事件。
- **验收**：
  - customer 即使知道隐藏路由或伪造 role/isAdmin 也无法查询/写运营数据。
  - staff/admin 合法推进一次；陈旧版本、退款暂停、非法分支和重复操作被拒绝。
  - 撤权后下一请求 FORBIDDEN 且页面退出；列表稳定排序和 cursor 可重放。
- **回滚点**：关闭 `FEATURE_STAFF_ENABLED` 隐藏入口并拒绝新运营写；不删除角色或审计，不影响顾客本人订单查询和在途对账。

### T05 — 生产路线与门店公开配置

- **优先级**：P0
- **建议 child slug**：`production-route-store-config`
- **状态**：现在即可编码；真实边界联调待地图/门店参数
- **依赖**：T01
- **范围/主要文件或集合**：
  - `cloudfunctions/orderService/index.js` 现有 geocode/route、结算报价与创建订单再校验
  - 首页、点单、结算、购物车涉及门店/营业时间/配送信息的页面
  - 配置字段：`ROUTE_ADAPTER`、`TENCENT_MAP_KEY`、`STORE_LATITUDE`、`STORE_LONGITUDE`、`STORE_NAME`、`STORE_ADDRESS`、`STORE_PHONE`、`STORE_BUSINESS_HOURS`、`TEST_ROUTE_DISTANCE_METERS`、`EXPIRE_SCHEDULER_TOKEN`、`ORDER_ADMIN_TEST_MODE`、`FEATURE_DELIVERY_ENABLED`
- **交付物**：
  1. 集中校验、生产 Tencent adapter、测试 adapter 隔离和服务端范围/计费结果。
  2. 创建订单再次报价并保存路线/地址/费用快照。
  3. 同源门店公开配置；合法电话才下发，生产配送失败时保留自取。
- **验收**：
  - 模拟范围内、边界、范围外、地址解析失败、Key/坐标缺失、超时/限流；任何生产失败都不使用测试距离/假费用。
  - 报价后篡改前端金额或使用陈旧报价不能绕过服务端重算。
  - `ORDER_ADMIN_TEST_MODE=disabled`、生产 `TEST_ROUTE_DISTANCE_METERS` 为空时测试路径不可达。
- **回滚点**：`FEATURE_DELIVERY_ENABLED=false` 关闭配送新单，保留自取和历史路线快照；不删除已创建订单。

### T06 — 订阅消息授权与 outbox

- **优先级**：P0
- **建议 child slug**：`subscription-outbox`
- **状态**：T01 后即可编码；真消息待模板 ID/关键词
- **依赖**：T01；业务事件对接 T02/T03/T04
- **范围/主要文件或集合**：
  - outbox、发送 worker/定时补偿、订单相关页面授权入口
  - 字段：`WECHAT_SUBSCRIBE_ORDER_STATUS_TEMPLATE_ID`、`WECHAT_SUBSCRIBE_REFUND_STATUS_TEMPLATE_ID`、`WECHAT_SUBSCRIBE_ORDER_DETAIL_PAGE`、`FEATURE_SUBSCRIPTION_ENABLED`
- **交付物**：
  1. 用户主动授权/拒绝状态处理。
  2. 支付、履约、退款业务事件到 outbox 的确定性去重。
  3. 生产/测试发送适配器、受控重试、终态失败、补偿与脱敏观测。
- **验收**：
  - 接受、拒绝、模板缺失、外部失败、重复业务事件、worker 重跑均不影响核心交易且不重复发送。
  - 业务事务不等待发送网络；生产缺模板/flag 时明确不可发送，不写“已发送”假状态。
- **回滚点**：`FEATURE_SUBSCRIPTION_ENABLED=false` 停止新授权/发送；保留 outbox 事实，按运维决定重试或终止，不回滚订单。

### T07 — 客服、须知与经营证照固定内容

- **优先级**：P0（沿用总 PRD 的合规/公开内容范围）
- **建议 child slug**：`customer-content-compliance`
- **状态**：现在即可编码；真实发布待门店资料和证照
- **依赖**：T01；门店电话/营业时间读取复用 T05
- **范围/主要文件或集合**：
  - 首页与“我的”客服入口；新增 notice/license 只读页、固定 admin 内容维护页
  - public_config、notices、licenses、operation_audit
  - 门店字段只复用 `STORE_NAME/STORE_ADDRESS/STORE_PHONE/STORE_BUSINESS_HOURS`，不新增未登记的 env 名称
- **交付物**：
  1. 首页/“我的”统一官方 `open-type="contact"`，合法电话使用 `wx.makePhoneCall`。
  2. 版本化结构化已发布下单须知，空/失败分离，不接受任意 HTML。
  3. 证照只展示人工复核且已发布云资源、主体与更新时间；admin 服务端发布与审计。
- **验收**：
  - 公共配置失败时 contact 仍可用、营业时间可重试、非法电话隐藏。
  - 顾客不能写内容；staff 不能执行 admin 发布；示例、待审、撤回证照不以已公示状态展示。
  - 首页、点单、结算营业时间同源。
- **回滚点**：逐栏目关闭/隐藏，保留已发布版本和审计；未发布时显示真实状态，不回退硬编码或示例。

### T08 — 会员与积分账本

- **优先级**：P1
- **建议 child slug**：`membership-points-ledger`
- **状态**：现在即可编码；真实退款联合验收依赖 T03
- **依赖**：T01、T03 退款成功事件合同
- **范围/主要文件或集合**：
  - users、score_ledgers、会员/积分页面与订单 FINISHED 事件
  - `cloudfunctions/benefitService/**` 及积分调整路径
- **交付物**：
  1. 幂等免费开卡、真实会员状态/开卡时间、积分余额/明细。
  2. FINISHED 时按折后商品实付 `floor(cents/100)` 发分，配送费排除，`order_award:<orderId>` 唯一。
  3. `order_refund:<orderId>` 幂等冲正、余额不足 `pointsDebt`、后续积分先偿债、债务期禁兑换。
  4. 生日折扣/优先配送/双倍积分配置默认关闭且 UI 不展示未启用项。
- **验收**：
  - 重复开卡/FINISHED/退款回调不重复建卡、发分或冲正。
  - 开卡前、取消、退款暂停订单不发分；无原 award 的退款是可审计 no-op。
  - 债务不阻断退款，获得/管理员加分先还债，债务清零前兑换被服务端拒绝。
- **回滚点**：关闭开卡/发分入口，保留 ledger 和 debt；不得删除或重算既有积分事实。

### T09 — 六种券规则与线上 RESERVED 闭环

- **优先级**：P1
- **建议 child slug**：`benefit-reservation-online`
- **状态**：现在即可编码；真实支付联测依赖 T02
- **依赖**：T01、T02 支付/取消/超时事件合同、T08 债务检查
- **范围/主要文件或集合**：
  - `cloudfunctions/benefitService/**`、`config/benefits.schema.json`
  - `miniprogram/pages/scores/**`、checkout/cart/order 快照
  - 六个固定积分商品 ID、现有图片映射、结构化 `usageRule/ruleVersion`
- **交付物**：
  1. 四档满减、8/10 寸 8.8 折、全场 8 折的整数分服务端计价器；一单一券、不叠加、配送费排除。
  2. 默认精确 30 天有效；创建订单事务 `ACTIVE -> RESERVED`，支付成功 `USED`，取消/超时/明确失败释放，未知结果保持预占。
  3. 订单规则/优惠/适用行快照；已支付退款不返券。
- **验收**：
  - 六种门槛、适用规格、舍入、规则版本和客户端金额篡改都有边界测试。
  - 两订单抢券、支付回调与超时竞态、预占后自然到期、支付结果未知、重复释放均只有一个合法结果。
  - 规则/商品后改不影响历史订单；服务端从不解析标题计价。
- **回滚点**：关闭线上选券/新预占；保留已 RESERVED 的支付/取消/查询收敛，不能批量盲目释放。

### T10 — 线下两阶段权益核销

- **优先级**：P1
- **建议 child slug**：`benefit-offline-redemption`
- **状态**：前置完成后即可编码，不需要外部生产凭据
- **依赖**：T04、T09
- **范围/主要文件或集合**：
  - benefitService 的 inspect/confirm、POS 小票/流水唯一性、operation_audit
  - staff workbench 核销页面
- **交付物**：
  1. inspect 只查询状态/规则，不修改权益。
  2. confirm 接收门店商品 ID、规格、数量与 POS 小票号，复用 T09 计价器并原子 `ACTIVE -> USED`。
  3. 线上/线下互斥、交易流水幂等、规则快照与审计。
- **验收**：
  - staff/admin 可核销；customer、伪造角色、RESERVED/USED/EXPIRED/REVOKED、错误规则商品均被拒绝。
  - 同一 POS 流水重放返回同一结果；线上预占与线下确认并发只有一方成功。
- **回滚点**：隐藏/禁用线下 confirm，inspect 可按需只读保留；不撤销已核销事实。

### T11 — 地址簿与结算快照

- **优先级**：P1
- **建议 child slug**：`address-book-checkout`
- **状态**：现在即可编码
- **依赖**：T01；配送地址联测对接 T05
- **范围/主要文件或集合**：
  - addresses 集合及服务；新增地址页/选择页
  - `miniprogram/pages/checkout/**`、orders 的 `addressSnapshot`
- **交付物**：
  1. OPENID 隔离的 CRUD、最多 10 条、事务保证至多一个默认。
  2. `wx.chooseAddress` 仅主动导入并预填，确认后保存；仍允许结算临时填写。
  3. 下单服务端验证地址所有权并复制不可变快照。
- **验收**：
  - 跨用户访问、超过 10 条、并发设默认、非法字段都被拒绝。
  - 编辑/删除地址不改变历史订单；客户端缓存不是权威，日志无完整地址。
- **回滚点**：隐藏地址簿选择并回退到现有临时填写；历史 `addressSnapshot` 保留，地址数据不删除。

### T12 — 个人资料、账号设置与 UI 清理

- **优先级**：P2
- **建议 child slug**：`profile-settings-ui-cleanup`
- **状态**：依赖页面路由稳定后即可编码
- **依赖**：T07、T08、T11；支付/路线测试文案清理由 T02/T05 提供真实状态
- **范围/主要文件或集合**：
  - 新增 profile/settings/删除申请页面与服务
  - `miniprogram/pages/my/**`、cart/goods/checkout/order-detail/index 等 8 页入口回归
  - 头像云存储白名单、账号删除请求、项目缓存键清单
- **交付物**：
  1. 自愿头像/昵称，会员/积分只读；不采集手机号/性别/地区。
  2. 隐私说明、真实授权状态、只清项目缓存、幂等账号数据删除申请/状态。
  3. 清除固定头像昵称、固定配送日期、测试支付/距离/通知、未兑现权益、“开发中” Toast 和无绑定编辑入口。
  4. 所有页面加载/空/失败/内容状态和重试。
- **验收**：
  - 服务端只更新资料白名单，上传类型/大小/归属受控；核心流程不要求授权资料。
  - 重复删除申请返回同一状态且不即时物理删除交易/审计记录。
  - 8 个现有页面和新增隐藏页逐控件检查：每个入口有真实动作、明确不可用态或已移除。
- **回滚点**：逐页 flag 隐藏新入口，保留资料、删除申请和已发布内容；不恢复虚假默认承诺。

### T13 — 生产外部配置与真实联调

- **优先级**：P0 生产上线门
- **建议 child slug**：`production-external-integration`
- **状态**：**需要用户/环境负责人提供外部参数后才能完成**；不阻塞 T01–T12 开发
- **依赖**：T02、T03、T05、T06、T07 的开发完成门
- **范围/主要文件或集合**：
  - 只配置目标 CloudBase 环境和服务端密钥引用；不修改/提交真实值到示例文件
  - 字段严格来自现有模板：
    - 已知标识：`CLOUDBASE_ENV_ID`、`WECHAT_MINIPROGRAM_APP_ID`
    - 路线/门店：`ROUTE_ADAPTER`、`TENCENT_MAP_KEY`、`STORE_LATITUDE`、`STORE_LONGITUDE`、`STORE_NAME`、`STORE_ADDRESS`、`STORE_PHONE`、`STORE_BUSINESS_HOURS`、`TEST_ROUTE_DISTANCE_METERS`
    - 运维：`EXPIRE_SCHEDULER_TOKEN`、`ORDER_ADMIN_TEST_MODE`
    - 支付退款：`WECHAT_PAY_MODE`、`WECHAT_PAY_MCH_ID`、`WECHAT_PAY_APP_ID`、`WECHAT_PAY_MCH_CERT_SERIAL_NO`、`WECHAT_PAY_MCH_PRIVATE_KEY_REF`、`WECHAT_PAY_API_V3_KEY_REF`、`WECHAT_PAY_VERIFY_MODE`、`WECHAT_PAY_PUBLIC_KEY_ID`、`WECHAT_PAY_PUBLIC_KEY_REF`、`WECHAT_PAY_NOTIFY_URL`、`WECHAT_REFUND_NOTIFY_URL`
    - 订阅：`WECHAT_SUBSCRIBE_ORDER_STATUS_TEMPLATE_ID`、`WECHAT_SUBSCRIBE_REFUND_STATUS_TEMPLATE_ID`、`WECHAT_SUBSCRIBE_ORDER_DETAIL_PAGE`
    - 开关：`FEATURE_PAYMENT_ENABLED`、`FEATURE_REFUND_ENABLED`、`FEATURE_DELIVERY_ENABLED`、`FEATURE_SUBSCRIPTION_ENABLED`、`FEATURE_STAFF_ENABLED`
- **交付物**：
  1. 环境变量/密钥引用检查单，商户 AppID 绑定与支付/退款权限确认。
  2. 真实小额支付与整单退款记录，回调/主动查询/金额对账证据。
  3. 真实门店范围内/边界/范围外/地图故障验证。
  4. 订阅消息接受/拒绝/失败/跳转验证，真实证照公示检查。
  5. 告警、补偿、开关和回滚演练记录。
- **验收**：
  - 密钥正文不在仓库、客户端、日志、截图或任务文档；`*_REF` 指向服务端安全存储。
  - 生产 `ORDER_ADMIN_TEST_MODE=disabled`、`TEST_ROUTE_DISTANCE_METERS` 为空，测试适配器不可达。
  - 每个 feature flag 仅在对应真实能力验收通过后开启；未提供参数的能力保持 false 且稳定失败关闭。
- **回滚点**：逐项关闭 feature flag，继续处理既有支付/退款回调、查询和 outbox；不撤销已确认财务事实。

### T14 — Parent 跨阶段集成与发布门禁

- **优先级**：每阶段发布前必做
- **建议 child slug**：`cross-phase-release-gate`
- **状态**：对应 child 完成后执行
- **依赖**：
  - P0：T01–T07；生产开放另依赖 T13
  - P1：T08–T11，且 T02/T03/T04 稳定
  - P2：T12
- **范围/主要文件或集合**：全任务文档、所有受影响页面/云函数/schema/索引/迁移、微信开发者工具与 CloudBase 目标环境
- **交付物**：
  1. parent 级合同一致性检查：金额、角色、状态、快照、错误码、幂等、审计、隐私。
  2. 自动化/真机/E2E 报告、迁移 dry-run/执行报告、索引与云函数依赖清单。
  3. P0/P1/P2 各自 feature flag、灰度、观测窗口、回滚演练和上线结论。
- **验收**：
  - `npm test` 及 orderService、benefitService、共享观测测试通过；新增领域测试纳入统一命令。
  - 微信开发者工具编译和真机主流程通过；每个云函数部署包包含 `wx-server-sdk` 等运行依赖。
  - 受控环境覆盖支付/退款/路线/消息、角色越权、券并发、积分债务、地址隔离和页面四态。
  - 生产开放必须再通过 T13；没有外部参数时只允许标记“开发完成，生产 flag 关闭”。
- **回滚点**：按阶段/能力关 flag；旧读路径至少保留一个稳定发布周期；回调/对账/outbox/RESERVED 收敛消费者保持运行。

## 5. “现在编码”与“外部参数”边界

### 现在即可完成

- 所有 schema、迁移、状态机、权限、页面、适配器接口、显式测试适配器、配置校验、错误码、幂等、outbox、审计和自动化测试。
- 支付/退款验签解密代码与伪造/错金额等测试，可使用受控测试材料或 mock，不需要生产私钥入库。
- 地图 adapter 与配置失败关闭测试、订阅消息 adapter/outbox 与拒绝授权测试。
- P0/P1/P2 的开发完成门和本地/测试 CloudBase E2E。

### 只有生产联调被外部输入阻塞

- 微信支付商户号、证书序列号、安全存储中的私钥/APIv3 key/微信支付公钥引用、实际回调 HTTPS 地址。
- 腾讯地图 WebService Key、经人工核验的 GCJ-02 门店经纬度和真实门店资料。
- 小程序订阅消息模板 ID 及实际模板关键词顺序。
- 真实经营证照材料、平台客服能力和目标环境发布权限。

这些输入未齐时，T02/T03/T05/T06/T07 仍可完成开发验收；T13 保持未完成，相应生产 flags 保持 `false`。

## 6. 最终集成门禁

### Gate A：child 完成门

- child 范围无扩张，PRD/设计/实现/测试同步。
- 自动化、迁移 dry-run、日志脱敏、幂等与越权测试通过。
- 明确回滚点已验证；未取得生产参数的功能稳定 fail closed。

### Gate B：P0 开发完成门

- T01–T07 全部通过 child 完成门。
- 支付/退款生产适配器代码、路线/消息适配器、工作台、证照/内容路径均可部署。
- 受控测试环境完成端到端和异常矩阵；不要求生产凭据。

### Gate C：P0 生产开放门

- T13 通过真实小额支付/整单退款、真实路线边界/故障、订阅接受/拒绝、证照/客服和告警回滚验证。
- 对应 feature flags 才可逐项开启；任一能力未过门只关闭该能力，不阻塞自取或已验证能力。

### Gate D：P1/P2 阶段门

- P1：T08–T11 完成，并与支付/退款/工作台做跨域回归；积分、权益、地址事实可审计。
- P2：T12 完成，现有 8 页与新增页无固定假数据、测试承诺、Toast 占位或无绑定入口。

### Gate E：Parent 关闭门

- T14 汇总所有验收、迁移、部署、观测和回滚证据。
- 未完成的生产参数只能记录为“生产上线输入”，不得把代码任务标成失败，也不得把对应功能 flag 打开。
- P0/P1/P2 的范围与 `prd.md` 一致，无新增部分退款、库存、复杂后台、进阶会员权益或通用 CMS。

## 7. 验证命令与人工检查

```powershell
npm test
node --test cloudfunctions/orderService/test/*.test.js
node --test cloudfunctions/benefitService/test/*.test.js
python ./.trellis/scripts/task.py validate .trellis/tasks/08-28-audit-missing-page-features
```

每个 child 还需记录其新增测试命令。最终在微信开发者工具执行编译/真机调试，并在 CloudBase 检查集合索引、云函数依赖、环境变量、定时/补偿任务和日志脱敏。

## 8. 尚需用户决策

无阻塞性产品决策。外部商户、地图、消息、门店和真实证照参数是 T13 的生产上线输入，字段与填写位置已经由现有两份配置文档锁定；缺失时不影响 T01–T12 开发，但对应生产能力不得开启。
