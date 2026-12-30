# Points and benefits contracts

## Scope

`cloudfunctions/benefitService` is the server boundary for score balances, store items, user benefits, redemption, and administrative score adjustments. Clients submit intent only; the function derives balances, prices, stock, status, and ownership from CloudBase.

## Data contracts

- `scores_store`: `_id`, `title`, `requiredScores` (positive integer), `stock` (non-negative integer), `status` (`1` listed), optional `expireTime`.
- `benefits`: unique `benefitCode`, owner `_openid`, `scoreItemId`, immutable `itemSnapshot`, `status` (`ACTIVE|USED|EXPIRED|REVOKED`), `expiresAt`, timestamps.
- `benefit_redemptions`: unique composite `(_openid, requestId)` and the successful result used for idempotent retries.
- `scores_log`: one balance change record for every redemption or administrative adjustment.

## Function API

`benefitService({ action: 'listStore' | 'listBenefits' | 'redeem' | 'redeemBenefit' | 'adjust', ... })`.

`redeem` requires a valid `scoreItemId` and bounded `requestId`; it returns a benefit code, remaining integer balance, status, and expiry. `redeemBenefit` requires an administrator and a benefit code. `adjust` requires an administrator, target openid, non-zero bounded integer delta, and an audit reason.

## Invariants

1. Redemption runs in one transaction: balance deduction, stock decrement, score log, benefit creation, and idempotency record either all commit or all roll back.
2. A retry by the same owner and request ID returns the stored successful result without another deduction. Unique indexes are required in deployment.
3. Ownership is taken from `cloud.getWXContext().OPENID`; event-provided openids are ignored. Benefit lists are owner-scoped.
4. A benefit is redeemable only while effectively `ACTIVE` and before `expiresAt`; successful redemption changes it to `USED`. Concurrent redemption must be rejected by a conditional update/transaction conflict.
5. Expiry defaults to 30 days when the store item has no future expiry. Status is evaluated lazily as `EXPIRED` for reads.
6. Roles are enforced server-side: both benefit redemption and score adjustment require exactly one trusted `roles` record whose role is `admin`. Legacy `staff`, customer, missing, or duplicate role records fail closed. Logs contain hashed administrator identifiers, never raw openids.

## Error contract

Use stable codes such as `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_ARGUMENT`, `ITEM_UNAVAILABLE`, `OUT_OF_STOCK`, `INSUFFICIENT_SCORES`, `BENEFIT_NOT_FOUND`, `BENEFIT_UNAVAILABLE`, and `REDEEM_FAILED`. Do not expose database errors or sensitive identifiers to clients.

## Good / bad examples

Good: read the authenticated user in the transaction, verify current balance and stock, then write all ledger records together; retry with the same request ID returns the original code.

Bad: trust a client-supplied balance, decrement stock outside the transaction, or allow a second operator to update an already-used benefit based only on a pre-read status.

## Verification

Unit tests cover normalization, request IDs, expiry, adjustment validation, and the unique administrator role boundary. Before release run `npm test`, `node --check` for changed functions, JSON parsing for new schemas, and a CloudBase/real-device smoke test covering duplicate redemption, insufficient points, stock exhaustion, customer/admin/legacy-staff roles, duplicate role records, and cross-account isolation.

## Scenario: 已兑权益稳定分页与复合索引

### 1. Scope / Trigger

- 触发条件：修改 `listBenefits` 的 owner 过滤、排序字段、游标或 `benefits` 索引。

### 2. Signatures

- API：`benefitService({ action: 'listBenefits', cursor?: string, pageSize?: number })`。
- Query：`where({ _openid }).orderBy('createdAt', 'desc').orderBy('_id', 'desc')`。
- Index：`owner_created_id(_openid ASC, createdAt DESC, _id DESC)`。
- Response：`{ success: true, data: { items, nextCursor, hasMore } }`。

### 3. Contracts

- `_openid` 始终来自 `cloud.getWXContext()`，客户端不得指定 owner。
- `nextCursor` 同时编码 `createdAt` 和 `_id`，用 `_id` 解决同一毫秒内的稳定顺序。
- 云端必须创建 `benefits` 集合和上述三字段复合索引；两字段的 `owner_created` 不能替代它。

### 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| `pageSize` 不在 1..50 | `INVALID_QUERY` |
| 游标无法解码为 `{ createdAt, id }` | `INVALID_CURSOR` |
| `benefits` 集合为空 | 成功返回 `items: []`、`hasMore: false` |
| 集合未创建或复合索引缺失 | 记录服务端错误并返回 `INTERNAL_ERROR` |

### 5. Good / Base / Bad Cases

- Good：同一 `createdAt` 的多条权益按 `_id DESC` 稳定分页，不重复也不漏项。
- Base：新用户没有权益，页面显示空态，不视为错误。
- Bad：查询按 `_id` 二次排序，但 schema 只声明 `_openid + createdAt`。

### 6. Tests Required

- 契约测试同时读取 `benefitService/index.js` 和 `config/benefits.schema.json`，断言查询顺序与索引字段完全一致。
- 单元测试覆盖游标编解码、同时间戳顺序和空列表。
- CloudBase 冒烟测试覆盖无权益用户、多页权益和跨账号隔离。

### 7. Wrong vs Correct

#### Wrong

```json
{
  "fields": [
    { "fieldPath": "_openid", "order": "asc" },
    { "fieldPath": "createdAt", "order": "desc" }
  ]
}
```

#### Correct

```json
{
  "name": "owner_created_id",
  "fields": [
    { "fieldPath": "_openid", "order": "asc" },
    { "fieldPath": "createdAt", "order": "desc" },
    { "fieldPath": "_id", "order": "desc" }
  ]
}
```

## 第二阶段会员候选包

- 参阅 [候选包说明](../../../backend/club/README.md)。先验证 PostgreSQL 基线，再以 `backend/club` 增量构建。不可直接修改已核验的线上快照。会员启用时，旧版手动调分入口关闭，所有积分变动必须维护到期批次、冻结批次和欠分。
- `club.summary` 和 `club.ledger` 只读取当前用户。写操作使用 requestId，领取、兑码、绑卡和兑换必须与幂等记录在同一事务提交。禁止记录卡密、原始优惠码或会员码。会员码只用于管理员核验，不能代替券码或登录身份。
- 会员候选包的新发权益统一调用 `makeBenefitCode()`，返回 `TS` 加 24 位大写十六进制字符。覆盖活动领取、优惠码和两种会员模式的积分兑换。历史记录、幂等重试及核销匹配保留原券号，不按新格式重写。
- 订单只能抵扣当前用户已发行、未到期、面额有效的版本 1 代金券。先试算，再校验实付分值。提交后锁券和预留余额，支付确认后才赠分。锁定态不得核销，取消释放，整单退款只退有效活动券。纯积分和使用积分兑换券的订单不再赠分。
- 回归至少覆盖会员开关与旧数据、同账户重试、并发抢兑、支付重放、退款冻结与回退、旧批次到期、欠分和服务端复算。变更运行 `npm run check:club` 和 `npm run test:all`。
