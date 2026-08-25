# Technical Design

## Scope

本任务建立订单确认、履约报价、显式测试支付、订单查询、状态迁移和测试通知闭环。外部支付、驾车路线和订阅消息均通过适配器隔离；缺少生产凭据时失败关闭，不伪装成真实能力。

## Architecture

### Mini Program

- 新增 `checkout`：读取当前用户待结算购物车，加载服务端履约配置和可选时段，选择自提/配送，导入或手填地址，获取服务端报价并提交订单。
- 新增 `orders`：分页加载当前用户订单，按状态展示摘要并进入详情。
- 新增 `order-detail`：展示订单快照、状态历史、测试能力标识和当前允许操作。
- 购物车不再直接创建固定自提订单，而是携带选中购物车 ID 进入确认页；“我的”订单中心进入订单列表。
- 页面只提交意图和引用，不提交可被信任的价格、距离、状态或 openid。

### Cloud Functions and Shared Domain

- 将 `quickOrder` 演进为服务端订单创建入口，保留现有用户级 `requestId` 幂等和商品重新计价，扩展履约快照、报价及预约校验。
- 增加只读履约接口：返回门店公开信息、能力标识和服务端生成的时段；配送报价通过服务端路线适配器完成。
- 增加订单查询接口：列表和详情都强制 `_openid` 所有权过滤，并兼容旧订单缺失的新字段。
- 增加订单操作接口：创建/确认测试支付、取消待支付、申请退款、履约状态推进；全部调用同一个纯状态机模块。
- 增加可定时触发的过期处理入口，并在订单读取和支付操作前执行惰性过期检查，确保未配置定时器时仍不接受过期支付。
- 共享纯函数负责金额整数分、时段、地址、状态迁移、幂等键和适配器输出校验，便于 Node 测试。

## Server Configuration

履约配置由服务端模块提供，不接受客户端覆盖：

- 门店名称和地址：`苏州市吴中区木渎镇花样城`。
- 门店坐标：部署前配置；未配置时生产配送失败关闭，自提仍返回地址信息。
- 营业时段：每日 `09:00-21:00`，提前量 24 小时，粒度 60 分钟。
- 最大驾车距离：`30000` 米；费率：每开始 1000 米 `300` 分。
- 订单支付期限：30 分钟。
- `PAYMENT_ADAPTER=test`、`NOTIFICATION_ADAPTER=test` 必须被客户端能力字段和订单记录明确展示。
- 路线适配器：测试环境接收受控 fixture/test distance；生产环境仅允许配置真实 WebService Key 的实现。
- 地址解析生产计费采用保守门槛 `reliability >= 7` 且 `level >= 9`；低于门槛要求用户补全地址，不用模糊坐标收费。
- 驾车路线固定请求策略并选择该策略返回的第一条有效路线；适配器校验候选非空及距离为有限非负整数米。

## Data Contracts

### Order Additive Fields

- `subtotalCents / deliveryFeeCents / totalPriceCents`：可信整数分；保留旧金额字段的读取兼容。
- `fulfillmentType`：`STORE_PICKUP | DELIVERY`。
- `storeSnapshot`：门店名称、地址、经纬度及配置版本。
- `addressSnapshot`：配送收件人、手机号、省市区、详细地址、解析坐标；自提为空。
- `scheduleSlot`：开始/结束时间、时区 `Asia/Shanghai`。
- `routeSnapshot`：provider、mode、distanceMeters、roundedKilometers、testMode；自提为空。
- `paymentMode`、`notificationMode`：明确记录测试/真实适配器模式。
- `expiresAt`、`paidAt`、`cancelledAt`、`finishedAt` 等生命周期时间。
- `statusHistory[]`：`from/to/at/source/eventId`；并发更新使用版本或事务条件保护。
- `version`：乐观并发版本；所有状态更新必须比较旧状态/版本。

### Payment Attempts

独立 `payment_attempts` 记录 `orderId + attemptId`、用户、模式、状态、创建/确认时间和幂等事件 ID。确认过程在事务中：校验所有权、未过期、状态为 `PENDING_PAY`，首次转 `PAID`，首次增加销量并写 outbox；重复事件直接返回已处理结果。

### Notification Outbox

独立 `order_notifications` 使用 `orderId + transitionEventId + eventType` 作为幂等键，记录 payload snapshot、adapter mode 和投递状态。测试适配器把记录标为 `TEST_RECORDED`，不调用外部发送接口。

## State Machine

| Fulfillment | Allowed main path |
| --- | --- |
| 自提 | `PENDING_PAY → PAID → BAKING → READY_FOR_PICKUP → FINISHED` |
| 配送 | `PENDING_PAY → PAID → BAKING → SHIPPING → FINISHED` |

分支规则：

- `PENDING_PAY → CANCELLED`：用户主动取消或超时任务取消，操作幂等。
- `PAID / BAKING / READY_FOR_PICKUP / SHIPPING → REFUND_REQUESTED`：用户提交占位申请；本阶段保持人工待处理，不模拟退款完成。
- `CANCELLED / FINISHED / REFUND_REQUESTED` 在本阶段均视为用户侧终态。
- 客户端用户操作只能取消自己的待支付订单或申请自己的退款；履约推进仅允许服务端受控测试/管理入口，不能接受客户端任意目标状态。

## Fulfillment Quote and Creation

1. 客户端获取服务端门店配置和时段。
2. 配送地址先做结构/手机号校验，再由服务端地理编码和驾车路线适配器计算距离。
3. 适配器输出必须是有限非负整数米；超过 30000 米失败。
4. 配送费按 `ceil(distanceMeters / 1000) * 300`，总价为服务端商品小计加配送费。
5. 创建订单时重新读取购物车与商品、重新校验时段，并重新计算或验证短期服务端 quote token；不能信任页面缓存报价。
6. 事务创建订单并按当前语义清理选中购物车；销量延迟到首次支付成功。

## Address UX and Privacy

- `wx.chooseAddress` 仅作为表单填充来源；取消、拒绝或 API 不可用都回到手工表单，不作为错误终点。
- 使用地址簿导入前在 `app.json.requiredPrivateInfos` 声明 `chooseAddress`，并以小程序管理后台接口权限为发布门禁；权限未开通时不调用该 API，只保留手工地址。
- 地址最少校验收件人、合法手机号、省市区和详细地址；完整字符串交给服务端地理编码。
- 日志不得输出完整地址、手机号、原始 API Key 或完整支付事件；错误返回使用稳定 code。

## Error Contract

继续使用 `{ success, data?, code?, errMsg? }`，新增稳定错误码，例如 `INVALID_ADDRESS`、`INVALID_PHONE`、`INVALID_SLOT`、`ROUTE_UNAVAILABLE`、`OUT_OF_DELIVERY_RANGE`、`ORDER_EXPIRED`、`INVALID_ORDER_TRANSITION`、`PAYMENT_ALREADY_CONFIRMED`、`FORBIDDEN`。页面按 code 映射可操作提示。

## Compatibility and Rollout

- 新字段全部采用增量方式；订单列表/详情为旧记录提供“信息缺失”兼容展示，不批量改写历史数据。
- 先上线纯领域模块和云函数测试，再上线查询页，最后切换购物车入口和“我的”入口。
- 测试适配器必须在配置、接口和 UI 三层显式标记，避免部署后被误认为真实服务。
- 首页门店展示改为同一配置来源或同步常量，移除深圳门店残留。

## Rollback

- 页面入口可回退到隐藏确认/订单入口，但不得恢复创建空地址或客户端可信价格的旧行为。
- 云函数按兼容字段逐步部署，旧客户端仍可读取稳定外层返回结构。
- 回滚外部适配器时切回显式测试模式；生产配送缺少路线能力时关闭配送，不降级为直线距离。
- 不删除集合、不清空订单、不执行不可逆数据迁移。
