# Research: 退款与取消 MVP 状态闭环

- Query: 本轮退款与取消是否应锁定为“仅整单退款、人工审核、回调确认”的 MVP；核查现有订单状态机、库存预占、支付/退款字段及积分耦合，并给出明确状态流、适用状态、资源与积分处理时点、可测试行为。
- Scope: internal
- Date: 2026-08-29

## Findings

### 结论

应锁定为“仅整单退款、人工审核、服务端发起、微信支付回调权威确认”的 MVP。该范围能形成可审计的财务闭环，同时避免部分退款、多次退款和自动审核带来的金额分摊、库存、优惠及对账复杂度。

但推荐规则必须作四项事实修正：

1. 当前项目没有真实微信支付/退款能力，只有测试支付确认；“发起微信退款与回调确认”是本轮要新增的生产能力，不能描述成现有能力。
2. 当前没有库存或履约资源预占，只有商品 `buyCount` 累计销量；未支付取消在现状下没有库存可释放，且不得把 `buyCount` 当库存回滚。
3. 当前订单消费不会发放积分；退款成功的积分冲正只能以“存在该订单原始积分发放流水”为前提，否则必须是可审计的 no-op。
4. `REFUND_REQUESTED` 目前被放在订单主状态并视作终态。完整退款闭环应保留履约状态，新增正交的 `refundStatus`；申请退款不等于订单已退款，也不能丢失申请前的履约位置。

### 现有实现事实

- 履约主路径为 `PENDING_PAY -> PAID -> BAKING -> READY_FOR_PICKUP/SHIPPING -> FINISHED`（`cloudfunctions/orderService/core.js:158`）。
- 未支付取消只允许 `PENDING_PAY -> CANCELLED`；退款申请只允许从 `PAID`、`BAKING`、`READY_FOR_PICKUP`、`SHIPPING` 进入 `REFUND_REQUESTED`，当前不允许已完成订单申请（`cloudfunctions/orderService/core.js:164`）。
- `REFUND_REQUESTED` 与 `CANCELLED`、`FINISHED` 一起被视作终态，现有代码没有审核、处理中、成功、失败、驳回等退款状态（`cloudfunctions/orderService/core.js:12`）。
- 订单操作只是通用状态变更；`requestRefund` 没有工作人员审核或支付平台调用（`cloudfunctions/orderService/index.js:218`、`cloudfunctions/orderService/index.js:323`）。
- 支付动作写入 `payment_attempts` 的测试 `CONFIRMED` 记录，页面也明确显示“测试支付”；没有微信支付交易号、商户退款单号或回调证据（`cloudfunctions/orderService/index.js:245`、`miniprogram/pages/order-detail/order-detail.wxml:4`、`config/payment_attempts.schema.json:2`）。
- 订单创建会删除购物车行，但没有创建库存、产能或配送时段预占记录（`cloudfunctions/orderService/index.js:166`、`cloudfunctions/orderService/index.js:203`）。
- 支付后唯一的商品侧写入是递增 `goods.buyCount`；数据库结构中商品也没有 `stock`/`reservedStock` 字段（`cloudfunctions/orderService/index.js:232`、`config/数据库结构说明.md:25`）。
- 订单支付不写积分；现有积分变化来自积分商城兑换或后台调整，且当前规则维护非负余额（`cloudfunctions/benefitService/index.js:50`、`cloudfunctions/benefitService/index.js:103`、`.trellis/spec/backend/points-benefits.md:31`）。
- 订单模型只声明 `REFUND_REQUESTED`，并将支付与通知模式固定为 `test`；订单 schema 没有退款状态、退款单号、退款金额、审核人和退款审计字段（`config/order.interface.ts:4`、`config/order.interface.ts:18`、`config/orders.schema.json:5`）。

### 明确的 MVP 状态模型

订单履约 `status` 与退款 `refundStatus` 分离：

- 履约状态继续使用 `PENDING_PAY | PAID | BAKING | READY_FOR_PICKUP | SHIPPING | FINISHED | CANCELLED`。
- 新增退款状态：`NONE -> REQUESTED -> PROCESSING -> SUCCEEDED`。
- 人工驳回：`REQUESTED -> REJECTED`。
- 支付平台受理、查询或回调失败：`PROCESSING -> FAILED`。
- 技术重试：`FAILED -> PROCESSING`，必须复用同一退款记录与同一 `out_refund_no`，不能新建第二笔退款。
- 只有在支付平台查询确认从未退款的前提下，工作人员才可将不可恢复的 `FAILED -> REJECTED` 并恢复履约；该动作必须记录证据和原因。
- 不增加独立 `APPROVED` 状态：工作人员审核通过时，在数据库事务内记录审核信息并把 `REQUESTED` 原子推进到 `PROCESSING`；事务提交后再调用外部退款接口。平台“已受理”仍是 `PROCESSING`，绝不能提前标记成功。
- `SUCCEEDED` 是财务终态；`REJECTED` 对顾客是终态；本 MVP 同一订单只允许一个退款聚合记录，不允许顾客再次申请、部分退款或多次退款。
- 历史 `status=REFUND_REQUESTED` 数据应迁移/兼容解释为：恢复或记录 `refundRequestedFrom`，设置 `refundStatus=REQUESTED`，不得直接视作退款成功。

当 `refundStatus` 为 `REQUESTED`、`PROCESSING` 或 `FAILED` 时设置/派生 `fulfillmentPaused=true`，所有履约推进必须拒绝。`REJECTED` 后解除暂停并回到申请前未改变的履约状态；`SUCCEEDED` 后永久禁止继续履约。这样可关闭“申请退款与门店推进订单并发”竞态。

### 适用订单状态与权限

- `PENDING_PAY`：顾客在过期前可直接取消；过期由系统取消。该状态不能走退款。
- `PAID`、`BAKING`、`READY_FOR_PICKUP`、`SHIPPING`、`FINISHED`：订单所有者可提交一次整单退款申请。完成订单走同一人工审核流程。
- `CANCELLED`、退款已 `SUCCEEDED`、已有退款聚合记录的订单：拒绝新申请。
- `REJECTED` 后不开放顾客二次申请；异常申诉由工作人员在同一审计记录上处理或线下处理，避免形成多笔退款。
- 只有服务端从用户资料校验出的 `staff/admin` 可审核、驳回和重试；客户端传入的角色、订单金额、退款金额、订单所有者和状态均不可信。
- 退款金额固定为服务端核验的实际已支付整单金额。生产退款前必须持久化并校验微信支付 `transaction_id/out_trade_no`、支付金额、商户号和订单绑定关系。
- 已完成订单是否可退由人工审核和配置的售后窗口决定；MVP 不在代码中臆造微信支付期限常量，生产接入时按官方接口约束校验。

### 资源释放、积分和优惠处理时点

| 时点 | 资源/库存 | 积分 | 优惠券/代金券 |
|---|---|---|---|
| 未支付取消或超时取消 | 在同一事务中仅释放真实存在的预占记录；当前代码无预占，所以是 no-op。不得递减 `buyCount`，也不自动恢复已删除的购物车行。 | 无变化 | 无变化 |
| 提交退款申请 `REQUESTED` | 只暂停履约，不释放库存或成品，不改变销量。 | 无变化 | 无变化 |
| 审核通过/平台处理中 `PROCESSING` | 无变化；平台受理不等于成功。 | 无变化 | 无变化 |
| 驳回 `REJECTED` | 解除暂停，继续原履约状态。 | 无变化 | 无变化 |
| 失败 `FAILED` | 保持暂停，待同单重试或经平台查询确认未退款后人工关闭。 | 无变化 | 无变化 |
| 权威回调确认 `SUCCEEDED` | 不自动把定制/易耗商品“回库”；如未来引入库存，只能由独立、显式的门店报损/回库动作处理。`buyCount` 是销量指标，不是库存；建议另记退款数量或净销售指标。 | 仅当存在该订单原始 `order_award` 流水时，原子、幂等冲正相同积分；当前没有原始发放时记录 no-op。积分已消费不足以冲正时不得阻断财务退款，推荐把不足部分记入 `pointsDebt`，后续获得积分先抵债。 | 默认不返还；当前订单也没有优惠券使用关联，因此现状是 no-op，未来接入后仍按不返券规则留审计。 |

积分冲正必须发生在签名校验通过且金额、商户、订单、支付单与退款单全部匹配的 `SUCCEEDED` 回调事务中，不能在申请、审核通过或接口受理时发生。积分补偿流水采用确定性键，例如 `order_refund:<orderId>:<refundId>`；重复回调不得二次扣减。若引入 `pointsDebt`，积分商城兑换在债务未清时必须不可用，订单发放和后台加分先抵债。

### 支付回调、幂等与审计边界

- 每个订单一个确定性退款记录（或对 `orderId` 建唯一约束），并持久化 `refundId`、`out_refund_no`、整单金额、审核人、审核原因、失败原因、平台状态与时间戳。
- 顾客申请带 `requestId`；重复提交返回同一结果。审核通过和失败重试始终复用同一 `out_refund_no`。
- 数据库事务只负责抢占/推进状态，外部微信退款调用在事务提交后执行，避免在事务中等待网络请求。
- 微信回调必须验证签名并解密，核对商户、支付单、退款单、订单和金额；普通顾客 `OPENID` 不是回调鉴权依据。
- 回调事件、积分补偿、通知/outbox 都必须有唯一幂等键。追加式审计记录包含 from/to、来源角色、原因、平台安全元数据和时间戳；不得记录原始敏感回调正文。
- 增加主动查询/对账补偿任务，用于回调丢失时把 `PROCESSING/FAILED` 收敛到平台权威结果。
- 保留显式测试退款适配器供自动化测试；生产配置缺失必须 fail closed，不能用测试成功替代真实退款。

### 可测试验收行为

1. `PENDING_PAY` 顾客取消或系统超时只成功一次；有预占时恰好释放一次，无预占时库存数据完全不变；购物车不被静默恢复。
2. 退款申请仅允许订单所有者从 `PAID/BAKING/READY_FOR_PICKUP/SHIPPING/FINISHED` 发起；`PENDING_PAY/CANCELLED`、重复申请和非所有者均被拒绝。
3. 申请后保留原履约状态但暂停推进；退款申请与履约推进并发时，条件更新/版本校验保证只能有一个合法结果。
4. 顾客不能审核、驳回或重试；只有服务端确认的 `staff/admin` 可以操作，客户端伪造角色无效。
5. 审核通过的重复请求只调用一次退款适配器，或始终复用同一 `out_refund_no`；平台受理后仍显示 `PROCESSING`。
6. 只有签名有效且商户、订单、支付单、退款单、金额完全匹配的回调可推进 `SUCCEEDED`；伪造、金额不符、重复和乱序回调均不产生重复副作用。
7. `FAILED` 不释放资源、不冲正积分、不返券；工作人员重试复用同一退款记录。只有查询确认未退款后才能人工关闭并恢复履约。
8. `SUCCEEDED` 金额必须等于服务端记录的实际整单支付金额；部分金额参数、第二次退款和新退款单号均被拒绝。
9. 无订单积分发放流水时退款成功不改余额并记录 no-op；有发放流水时精确冲正一次；积分已消费不足时记债但退款仍成功；重复回调不重复冲正。
10. 任一退款状态都不返还优惠券/代金券；未来存在订单优惠关联后仍保持该断言。
11. `REJECTED` 记录必填原因、解除暂停并恢复原履约状态；`SUCCEEDED` 后任何履约推进永久被拒绝。
12. 每个状态变化只发出一条去重通知并追加一条不可变审计事件；主动查询与回调最终收敛到同一平台权威状态。
13. 测试适配器可模拟受理、失败、成功回调、重复回调和回调丢失；生产配置缺失时明确失败且绝不伪造退款成功。
14. 历史 `REFUND_REQUESTED` 订单迁移后为 `refundStatus=REQUESTED`，能进入审核流程，不会被误认为已退款。

## Files Found

- `cloudfunctions/orderService/core.js` — 订单状态机、终态判定、顾客动作及测试能力声明。
- `cloudfunctions/orderService/index.js` — 订单创建、测试支付、通用状态迁移、购物车删除和销量递增。
- `cloudfunctions/orderService/test/core.test.js` — 当前退款申请占位状态的单元测试。
- `cloudfunctions/orderService/test/index.test.js` — 测试支付幂等与取消约束测试，缺少真实退款闭环测试。
- `miniprogram/pages/order-detail/order-detail.js` — 前端订单状态映射和动作派生。
- `miniprogram/pages/order-detail/order-detail.wxml` — 测试支付/取消/退款申请入口。
- `config/order.interface.ts` — 当前订单状态和测试能力类型契约。
- `config/orders.schema.json` — 当前订单持久化字段，未含退款实体字段。
- `config/payment_attempts.schema.json` — 测试支付尝试结构，无生产支付/退款标识。
- `config/数据库结构说明.md` — 商品、用户和积分流水现有字段说明。
- `config/订单履约部署说明.md` — 明确生产支付与通知适配器尚未接入。
- `cloudfunctions/benefitService/index.js` — 积分商城扣分和后台调整事务。
- `cloudfunctions/manageScores/index.js` — 旧积分兑换扣分路径。

## Code Patterns

- 状态迁移集中定义并由服务端验证：`cloudfunctions/orderService/core.js:158`、`cloudfunctions/orderService/index.js:218`。
- 订单事务使用条件读取后更新，并以 `requestId`/操作日志做部分幂等：`cloudfunctions/orderService/index.js:166`、`cloudfunctions/orderService/index.js:245`。
- 积分兑换采用事务内余额校验、扣减与流水写入：`cloudfunctions/benefitService/index.js:50`。
- 管理操作存在从用户集合读取角色并在服务端校验的可复用模式，但订单服务尚未接入：`cloudfunctions/benefitService/index.js:80`。

## External References

- 本次仅核查仓库事实，未引用外部文档。实现生产微信退款前必须以届时的微信支付官方退款 API、回调验签/解密、证书轮换与退款期限文档为准，不得凭当前测试适配器推断生产契约。

## Related Specs

- `.trellis/spec/backend/order-fulfillment.md` — 订单状态迁移、所有权、幂等和服务端金额约束。
- `.trellis/spec/backend/database-guidelines.md` — 聚合根、事务、复合索引与集合边界。
- `.trellis/spec/backend/points-benefits.md` — 积分账本、余额与兑换不变量。
- `.trellis/spec/backend/quality-guidelines.md` — 幂等、错误映射和生产依赖约束。
- `.trellis/spec/guides/cross-layer-thinking-guide.md` — 跨页面、云函数、数据库和外部支付的数据流检查。

## Caveats / Not Found

- 未找到生产微信支付下单、支付回调、退款 API、退款回调或退款查询实现；MVP 上线前这些是硬依赖。
- 未找到库存、产能、配送时段预占实体或字段，所以“取消释放预占”在当前系统只能是 no-op；未来新增预占后才执行精确释放。
- 未找到订单消费积分发放流水，也未找到订单使用优惠券/代金券的关联。积分冲正和不返券必须按“存在原始关联才补偿，否则审计 no-op”的契约实现。
- 当前积分规范和代码假设余额非负；如果同一轮加入订单消费积分发放，必须同步加入 `pointsDebt`（或等价的已明确债务模型），否则积分已消费后无法做到“退款必成功且精确冲正”。
