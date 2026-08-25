# CloudBase Database Guidelines

## Scenario: Trusted cart and idempotent checkout

### 1. Scope / Trigger

- Apply this contract whenever a mini-program page creates or changes a cart row, settles cart rows into an order, or redeems points.
- The client submits intent only. Identity, ownership, goods status, exact specification keys, quantity, price, points balance, and stock are server-authoritative.

### 2. Signatures

- `syncCart({ deleteId })` removes one owned cart row.
- `syncCart({ items: [item] })` adds or updates exactly one cart row. Add uses `goodsId`; update uses the cart row `_id`.
- `quickOrder({ cartItemIds, requestId, fulfillmentType: 'STORE_PICKUP' })` creates or replays one order.
- `manageScores({ action: 'redeem', scoreItemId })` is the only public score mutation.
- `orders` stores `_openid`, `requestId`, trusted item snapshots, and integer-cent totals. The compound `owner_request_id` index on `[_openid, requestId]` must be unique in deployed CloudBase.

### 3. Contracts

- Identity always comes from `cloud.getWXContext().OPENID`; ignore identity-like event fields.
- IDs are trimmed strings of 1-64 characters. `requestId` matches `^[A-Za-z0-9_-]{12,64}$`.
- Quantity is a finite integer from 1 through 99.
- A specification contains exactly `size`, `filling`, `card`, `candle`, `mention`, `packaging`, and `cream`; every value must exist in the current `goods.specConfig`.
- Cart and order names, images, specifications, and prices are rebuilt from an active goods document. Persist and calculate money in integer cents; yuan fields are compatibility projections only.
- `syncCart` accepts exactly one operation kind per request and one item per item operation. Validate the complete operation shape before the first write.
- `quickOrder` uses a deterministic order document ID derived from `OPENID + requestId`. Order creation, sales increments, and cart removal share one transaction. A retry returns the same `orderId` with `idempotentReplay: true`, including when another concurrent transaction committed first.
- Cloud-function responses retain `{ success, data?, code?, errMsg? }`.

### 4. Validation & Error Matrix

| Condition | Code / behavior |
| --- | --- |
| Missing WeChat identity | `UNAUTHENTICATED` |
| Mixed/missing cart operations, multiple item writes, malformed IDs, duplicate cart IDs | `INVALID_ARGUMENT` |
| Quantity is zero, negative, fractional, non-finite, or greater than 99 | `INVALID_QUANTITY` |
| Specification keys or option values do not match the current goods document | `INVALID_SPEC` |
| Goods is missing or `status !== 1` | `GOODS_OFF_SHELF` |
| Cart row does not belong to the authenticated user | `FORBIDDEN` |
| Invalid checkout key | `INVALID_REQUEST_ID` |
| Fulfillment is not `STORE_PICKUP` until delivery is implemented | `INVALID_FULFILLMENT` |
| Public score action is not `redeem` | `FORBIDDEN_ACTION` |
| Same owner and request ID is retried | success with the original order ID; never create a second order |
| Transaction fails before commit | no order, sales increment, cart deletion, score change, stock change, or audit-log fragment remains |

### 5. Good/Base/Bad Cases

- Good: an authenticated user submits one owned cart ID plus a fresh valid request ID; the server reloads goods, recalculates cents, commits once, and removes that cart row.
- Base: the same user retries the same request ID after a timeout; the function returns the persisted order with `idempotentReplay: true`.
- Bad: a request supplies another user's cart ID, a forged price, an extra specification key, or both `deleteId` and `items`; reject it before any write.

### 6. Tests Required

- Assert forged `openid`, name, image, and price never affect persisted cart/order snapshots.
- Assert another user's cart ID cannot be read for checkout, updated, or removed.
- Assert 0, negative, fractional, `NaN`, `Infinity`, and over-limit quantities fail without writes.
- Assert off-shelf goods and missing, extra, or invalid specification choices fail without writes.
- Assert mixed cart operations are rejected before deletion and multi-item sync is rejected before insertion.
- Assert sequential and concurrent retries return one order ID and persist exactly one order.
- Inject a transaction failure and assert order, goods counters, cart, points, stock, and logs roll back as one unit for their respective flows.
- Verify all JSON parses, business JavaScript passes `node --check`, and the WeChat Developer Tools build is completed before deployment.

### 7. Wrong vs Correct

#### Wrong

```js
const openid = event.openid;
await db.collection('cart').doc(event.deleteId).remove();
const total = event.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
```

#### Correct

```js
const openid = cloud.getWXContext().OPENID;
const owned = await db.collection('cart')
  .where({ _id: deleteId, _openid: openid })
  .limit(1)
  .get();
// Reload active goods and exact spec options, calculate integer cents,
// then create the order and related writes in one idempotent transaction.
```

## 数据源

项目使用 `wx-server-sdk` 的 CloudBase Database，不使用 ORM。现有集合为：

- `goods`：商品、上下架、基础价格与规格配置
- `cart`：按 `_openid` 隔离的购物车快照
- `orders`：下单时的商品与金额快照
- `users`：会员和积分余额
- `scores_store`：积分商品与库存
- `scores_log`：积分变动审计记录

字段契约见 `config/数据库结构说明.md` 和 `config/*.interface.ts`。

## 身份与所有权

- 身份只能来自 `cloud.getWXContext().OPENID`。
- 禁止用 `event.openid` 覆盖调用者身份。现有 `manageScores` 的兼容写法属于高风险技术债，后续必须移除。
- 更新或删除用户资源时，查询条件必须同时包含 `_openid`。仅凭客户端传入文档 ID 操作是禁止模式；`syncCart` 当前按 ID 直接写入属于待修复项。
- 管理员操作必须有服务端角色校验，不能通过隐藏按钮或客户端 action 名称授权。

## 查询与写入

- 所有客户端数组、数量、字符串和对象在使用前验证类型、长度与取值范围。
- 商品查询必须验证 `status === 1`；购物车快照不可作为最终价格来源。
- 规格必须按 `goods.specConfig` 服务端核验并计价，不能信任页面拼接的规格文本或 `price`。
- 金额计算统一使用明确精度策略；上线支付前建议改为整数分，避免浮点金额。
- 列表查询设置排序、分页上限，并为 `_openid`、`status`、`category` 等高频过滤字段建立索引。

## 事务与幂等

`manageScores/redeemScoreItem` 展示了 `db.startTransaction()` 的现有事务模式。以下流程必须原子化或设计补偿：

- 扣积分 + 扣库存 + 写积分日志
- 创建订单 + 更新销量 + 清理购物车
- 支付回调 + 订单状态迁移

订单创建需要客户端请求 ID 或幂等键，防止重试产生重复订单。状态迁移只能沿允许的状态机前进。

## 命名和时间

- 集合名使用小写 snake_case，如 `scores_store`。
- 字段使用 lowerCamelCase，如 `requiredScores`、`createdAt`。
- CloudBase 系统字段保留 `_id`、`_openid`。
- 当前时间字段使用毫秒时间戳 `Date.now()`；新增字段保持一致，并在展示边界格式化。
