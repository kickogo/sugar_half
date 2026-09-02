# 员工履约与退款工作台：技术设计

## 1. 总体架构

在现有 `orderService` 云函数内新增独立的 `staff` 领域模块，对外提供能力探测、员工订单读取和履约推进接口。小程序新增 `services/staff.js` 与隐藏页面 `pages/staff-workbench/`，并在“我的”页通过能力探测结果决定是否显示入口。

顾客订单接口继续执行订单本人所有权校验；员工接口执行角色与功能开关校验；退款支付回调继续走支付平台可信路径。三条边界不相互复用授权结论。

## 2. 可信访问边界

### 2.1 能力探测

`staff.capabilities {}` 返回：

```js
{
  staffEnabled: Boolean,
  canUseStaffWorkbench: Boolean,
  role: 'staff' | 'admin' | null
}
```

- 身份只取云函数上下文的 OpenID。
- 精确查询当前用户的 `roles` 记录；必须且只能存在一条。
- 普通顾客返回不可用能力，不抛出内部配置细节。
- 客户端夹带 `_openid`、`role`、`actor` 等身份字段时拒绝请求并记录安全事件。

### 2.2 受保护操作

所有 `staff.order*` 及现有 `refund.staffList`、`refund.review`、`refund.retry` 在最外层共享守卫中执行：

1. 验证可信身份及禁止的身份字段。
2. 校验唯一的 `staff` / `admin` 角色；失败返回 `STAFF_FORBIDDEN`。
3. 校验 `FEATURE_STAFF_ENABLED`；失败返回 `STAFF_DISABLED`。
4. 再进入参数校验与领域逻辑。

退款模块内部保留既有角色检查作为纵深防御。支付回调、退款查询收敛和自动修复不经过员工功能开关。

### 2.3 稳定错误码

- `STAFF_FORBIDDEN`
- `STAFF_DISABLED`
- `STAFF_ORDER_NOT_FOUND`
- `STAFF_ORDER_STATE_CONFLICT`
- `INVALID_CURSOR`
- 既有 `INVALID_ARGUMENT`、退款领域错误码保持兼容

只有已通过角色校验的员工才能收到 `STAFF_DISABLED`，避免向普通顾客泄露后台开关状态。

## 3. API 契约

### 3.1 `staff.orderList`

请求：

```js
{ status?: String, cursor?: String, pageSize?: Number }
```

响应：

```js
{ orders: StaffOrderSummary[], hasMore: Boolean, nextCursor: String | null }
```

- `pageSize` 为 1 到 50。
- 按 `updatedAt DESC, _id DESC` 排序；状态筛选时使用相同尾部排序。
- 游标封装完整的 `updatedAt + _id`，服务端校验后再执行查询。
- 摘要只含订单号、履约方式、金额、商品摘要、订单/退款状态、版本和时间，不含完整地址、电话、坐标、OpenID 或支付响应。

### 3.2 `staff.orderDetail`

请求：`{ orderId }`

响应：`{ order: StaffOrderDetail }`

详情在摘要基础上增加履约所需商品明细，以及配送订单的收货人、电话和格式化地址。不得返回坐标、支付密钥、支付平台原始响应、OpenID 或内部审计数据。

### 3.3 `staff.orderAdvance`

请求：

```js
{ orderId: String, requestId: String, expectedVersion: Number }
```

响应：

```js
{ order: StaffOrderDetail, idempotent: Boolean }
```

客户端不传 `nextStatus`。服务端依据 `fulfillmentMode + currentStatus` 计算唯一下一状态，并在数据库事务内：

1. 重新读取订单。
2. 校验退款阻断状态和 `expectedVersion`。
3. 以当前员工与 `requestId` 组成幂等边界。
4. 更新订单状态与版本。
5. 追加一次状态历史与通知意图。
6. 写入一次脱敏审计记录。

重复请求返回首次结果，不重复产生副作用。冲突或非法迁移不修改任何数据，并记录脱敏安全事件。履约完成不在本任务中重复增加销量。

### 3.4 退款接口

页面直接复用 T03 契约：

- `refund.staffList { status?, cursor?, limit? }`
- `refund.query { refundId }`
- `refund.review { refundId, decision, requestId, expectedVersion, reason? }`
- `refund.retry { refundId, requestId, expectedVersion }`

退款列表保持 `updatedAt DESC, _id DESC` 的稳定游标与既有 DTO。

## 4. 数据与索引

`orders` 保留现有数据模型，沿用或补充 `version`、状态历史与操作幂等记录。具体落地前先确认当前订单历史/通知字段形态，优先复用现有事务辅助函数。

新增索引并同步 `config/orders.schema.json` 与 `config/foundation.indexes.json`：

- `updated_id`: `updatedAt DESC, _id DESC`
- `status_updated_id`: `status ASC, updatedAt DESC, _id DESC`

角色查询依赖 `roles._openid` 唯一约束。实现代码不得假设唯一索引绝对可靠，仍需拒绝零条或多条记录。

## 5. 审计、安全与隐私

- 成功的履约推进记录操作者哈希、角色、动作、资源类型/ID、结果码与时间，不记录明文身份。
- 非法访问、伪造身份字段、版本冲突、非法迁移和退款阻断记录安全事件。
- 日志使用结构化、脱敏的请求 ID、动作、结果码和耗时，不记录电话、地址或原始请求。
- 列表和详情分别使用显式 DTO 白名单，不将数据库文档直接返回给小程序。

## 6. 小程序状态与生命周期

### 6.1 “我的”页

- `onLoad` / `onShow` 调用能力探测。
- 使用递增请求序号丢弃过期响应。
- 探测失败按不可用处理，隐藏入口，不缓存放宽后的权限。

### 6.2 工作台页

- 页面包含“订单履约”和“退款处理”两个页签，各自维护 `idle/loading/empty/error/success`、游标、是否还有更多与请求序号。
- 筛选变化时重置列表；加载更多时按资源 ID 去重合并。
- 每次 `onShow` 重新探测能力。收到 `STAFF_FORBIDDEN` / `STAFF_DISABLED` 时清空列表与详情并安全返回上一页。
- 订单操作后只更新与服务端响应一致的记录；版本冲突时提示刷新，不进行乐观覆盖。
- `onHide` / `onUnload` 清理含电话与地址的详情对象。

## 7. 页面结构

- 顶部：工作台标题与两个页签。
- 订单页签：状态筛选、订单卡片、状态/退款提示、合法下一步按钮。
- 退款页签：状态筛选、退款卡片、审核/拒绝/重试操作。
- 订单详情：页内抽屉，仅在授权成功后加载；关键操作使用确认弹层并防重复点击。
- 兼容安全区、触控尺寸与长文本；不新增 tabBar 项。

## 8. 测试策略

- 单元/领域测试：角色唯一性、开关、禁止身份字段、参数与游标、DTO 白名单。
- 事务测试：自取/配送完整路径、版本竞争、退款阻断、非法迁移、同请求重放、不同操作者 requestId 隔离。
- 退款回归：列表、审核、拒绝、重试、支付回调和自动收敛。
- 前端测试：能力刷新、权限撤销、过期响应、四种远程状态、分页去重、错误码映射、敏感详情清理。
- 静态与人工检查：JSON/JavaScript、相关测试、`git diff --check`、微信开发者工具页面与交互回归。

## 9. 发布与回滚

代码提交后生产仍保持 `FEATURE_STAFF_ENABLED=false`。索引、角色数据、开关与云函数部署必须在用户明确授权的上线步骤中执行。出现问题时关闭开关即可停止入口和新的员工写操作，且不得影响支付回调与退款自动收敛。
