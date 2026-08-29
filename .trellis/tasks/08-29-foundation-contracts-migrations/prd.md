# 跨阶段合同与兼容迁移地基

## Goal

在不改变现有 8 个顾客页面行为、不启用任何新生产能力的前提下，冻结 P0/P1/P2 共用的服务端合同，建立加法 schema、兼容读取、可重复迁移、幂等/鉴权/观测基础设施及云函数依赖部署检查。完成后，后续支付、退款、履约、权益、会员和账户 child 可以在同一套可信身份、整数分、状态、错误码与审计约束上独立开发。

## Parent scope

- Parent：`.trellis/tasks/08-28-audit-missing-page-features`
- 对应父任务：`T01 — 跨阶段合同与兼容迁移地基`
- 优先级：P0，必须先于 T02–T14
- 状态：现在即可编码，不依赖微信支付、腾讯地图或订阅消息生产参数

## Requirements

### 1. 冻结共享合同

- 金额字段和计算统一使用整数分；旧元字段只允许在兼容读取边界归一化，不作为新写入或权威计价来源。
- OPENID 只能来自 `cloud.getWXContext().OPENID`；客户端传入的 OPENID、role、isAdmin、金额和目标状态不可信。
- 角色合同为 `customer/staff/admin`。角色只能由受保护服务端或 CloudBase 控制台维护；旧 `isAdmin` 仅用于一次兼容迁移。
- API 保持 `{ success, data?, code?, errMsg? }`；列表使用稳定排序、完整排序键和不透明 cursor。
- 下单、支付回调、退款、权益、积分及运营动作使用相互独立的确定性幂等域；共享工具必须支持重放和并发条件更新。
- 状态历史、通知 outbox、不可变运营审计和脱敏安全事件使用统一基础合同，但本 child 不发送消息、不推进真实支付/退款或履约状态。

### 2. 加法 schema 与索引

- `orders` 预留整数分小计、优惠、配送费和总价，以及可选 `benefitSnapshot/addressSnapshot/routeSnapshot/storeSnapshot`、状态历史、支付/退款引用和正交 `refundStatus`。
- `refunds` 建立每订单唯一退款聚合所需的可选 schema 与唯一约束；本 child 只建立合同，不实现微信退款调用。
- `benefits` 增加 `RESERVED`、结构化 `usageRule/ruleVersion`、预占/使用渠道/POS 幂等字段，并保留 owner 稳定分页索引。
- `users/roles` 增加会员状态、开卡时间、积分债务和受保护角色的兼容字段；`score_ledgers`、`addresses` 仅建立后续功能需要的所有权、确定性 ID 和索引合同。
- `outbox`、运营审计、安全事件及固定公开配置/内容集合建立最小 schema、索引和脱敏字段边界。
- 所有变化均为加法；旧字段和旧读取路径不得在本 child 中删除。

### 3. 兼容迁移

- 迁移工具默认 dry-run，持久化必须显式 apply；支持分页断点、重复执行、冲突隔离和差异报告。
- 旧 `isAdmin` 迁移为可信角色时不得允许客户端借旧字段提权；迁移完成后长期鉴权不再依赖 `isAdmin`。
- 旧 `orders.status=REFUND_REQUESTED` 优先从状态历史恢复原履约状态，并设置 `refundStatus=REQUESTED`；证据不足时标记人工复核并暂停履约，不得臆设 `PAID`、退款成功或恢复履约。
- 六种现有积分券补齐固定商品 ID 对应的结构化规则与 `ruleVersion`；禁止按标题解析。无法唯一匹配的记录进入待人工清单。
- 缺少新增字段的旧订单、用户和权益必须通过兼容读取获得安全默认值。

### 4. 共享基础能力

- 在 `cloudfunctions/_shared/**` 提供或扩展统一响应、错误码、可信身份/角色校验、幂等、条件更新、cursor、feature flag、结构化日志、outbox 和审计基础能力。
- 日志不得记录原始 OPENID、手机号、地址、支付密文或用户输入全文；操作者使用不可逆哈希或受控资源 ID。
- 所有新 feature flags 默认关闭；配置缺失或非法时稳定 fail closed，不回退到测试能力。
- 每个需要 `wx-server-sdk` 的云函数部署包必须在自身 `package.json` 声明运行依赖，并提供可自动执行的部署依赖检查，防止云端再次出现 `Cannot find module 'wx-server-sdk'`。

## Out of scope

- 不实现 `wx.requestPayment`、微信支付/退款适配器、回调验签解密或真实对账。
- 不实现员工工作台、顾客页面、地址 CRUD、会员开卡/积分发放、券线上预占业务流或线下核销 UI。
- 不接入腾讯地图、订阅消息发送、客服、须知或证照发布流程。
- 不启用生产 feature flag，不需要用户提供支付、地图、订阅或证照参数。
- 不做部分退款、库存/产能预占、复杂后台、通用 CMS 或父任务列为非目标的能力。

## Acceptance Criteria

- [ ] schema/接口合同明确区分可信服务端字段与客户端意图，所有新金额字段为整数分。
- [ ] 新字段缺失时旧订单、用户、权益仍可安全读取；全部新 flags 关闭时现有 8 页及已有接口不被破坏。
- [ ] 角色只能由受保护服务端或控制台维护；客户端伪造 role/isAdmin/OPENID 被拒绝并产生脱敏安全事件。
- [ ] 幂等工具通过顺序重放和并发测试，同一业务键最多产生一次业务效果；不同业务域不会误去重。
- [ ] dry-run 不写数据库；apply 可分页续跑；第二次执行为 no-op；报告可统计成功、跳过、冲突和待人工记录。
- [ ] 历史 `REFUND_REQUESTED` 不会被当作退款成功；无法恢复原履约证据的记录进入人工复核并保持履约暂停。
- [ ] 六种券规则按固定商品 ID 结构化迁移，规则无法确认时不猜测、不按标题解析。
- [ ] 日志脱敏测试、cursor 稳定性测试、错误包络测试、条件更新测试和 feature flag fail-closed 测试通过。
- [ ] 所有云函数部署依赖检查通过，需使用 SDK 的函数自身声明 `wx-server-sdk`。
- [ ] 关闭新 flags 可回到旧读写入口；回滚不删除加法字段/集合或历史业务证据。

## Rollback

- 保持所有新 feature flags 为关闭状态，切回兼容旧读写入口。
- schema 和集合只做加法，回滚代码时保留已写入字段、迁移报告、状态历史和审计证据。
- 对无法证明安全的迁移行停止 apply、保留断点并进入人工清单，不执行破坏性反向迁移。

## Open Questions

无阻塞项。生产外部参数属于父任务 T13，不属于本 child。
