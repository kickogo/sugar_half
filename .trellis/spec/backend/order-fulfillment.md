# Order Fulfillment Contract

## 1. Scope / Trigger

Apply when creating, paying, expiring, listing, or fulfilling an order, or quoting delivery for the 木渎花样城 store. Clients submit intent only; the server owns totals, status, distance, ownership, and idempotency.

## 2. Signatures

- `orderService({ action: 'create'|'payment.create'|'payment.query'|'cancel'|'confirmPickup'|'list'|'detail', ... })`
- `quoteDelivery({ address, routeMode })` returns `{ distanceMeters, feeCents, routeMode }`.
- `expirePendingOrders({ token })` closes stale unpaid orders and is retry-safe.

## 3. Contracts

- Delivery store: 苏州市吴中区木渎镇花样城. Driving distance is rounded up to whole kilometres at 300 cents/km, capped at 30 km.
- Delivery slots are 09:00–21:00, hourly, and at least 24 hours ahead. Pickup does not require routing.
- `orders` stores `_openid`, trusted item snapshots, `subtotalCents`, `deliveryFeeCents`, `totalCents`, `fulfillmentType`, `scheduledAt`, `status`, `requestId`, and payment-attempt identity; money is integer cents.
- Test payment, notification, and route modes are explicit. Production delivery without a route provider/key or valid GCJ-02 store coordinates fails closed.
- User actions enforce the server-side state machine and ownership; repeated create/pay keys return the original result without duplicate effects.

## 4. Validation & Error Matrix

| Condition | Code / behavior |
| --- | --- |
| Missing identity or foreign order | `UNAUTHENTICATED` / `FORBIDDEN` |
| Invalid address, slot, fulfillment type, or request ID | `INVALID_ARGUMENT` / `INVALID_REQUEST_ID` |
| Over 30 km or unavailable production route | `OUT_OF_RANGE` / `ROUTE_UNAVAILABLE`; no payable delivery order |
| Pickup while routing is unavailable | Allowed; no route call |
| Pay after expiry/cancel or illegal transition | `ORDER_NOT_PAYABLE` / `INVALID_STATUS` |
| Repeated idempotency key | Original order/payment result; no duplicate side effects |

## 5. Good / Base / Bad Cases

- Good: reload goods, quote route, calculate cents, then commit one idempotent order.
- Base: a repeated payment request returns the existing payment attempt and order state.
- Bad: trust client distance/fee/status, treat `(0,0)` as a configured coordinate, or fall back from a production route failure to test distance.

## 6. Tests Required

- Assert fee boundaries, 30 km rejection, slot hours, 24-hour lead time, and pickup independence.
- Assert server repricing, owner isolation, legal/illegal transitions, expiry refusal, and sequential/concurrent idempotent create/pay.
- Assert blank route configuration fails closed in production and explicit test modes are persisted in attempts/logs.
- Verify indexes, scheduled expiry trigger, environment variables, CloudBase deployment, and real-device checkout manually.

## 7. Wrong vs Correct

### Wrong

```js
const feeCents = event.distanceKm * 300;
await db.collection('orders').doc(event.orderId).update({ status: event.status, feeCents });
```

### Correct

```js
const order = await loadOwnedOrder(openid, orderId);
const quote = await quoteDeliveryOnServer(address, routeMode);
assertTransition(order.status, action);
await commitIdempotentPaymentOrFulfillment({ openid, order, quote, requestId });
```

## Scenario: WeChat Pay v3 confirmation and convergence

### 1. Scope / Trigger

- Apply whenever order payment is created, queried, confirmed by an HTTP notification, replayed, or exposed to a mini-program page.
- The client submits payment intent only. Only a verified provider fact may transition an order to `PAID`.

### 2. Signatures

- `orderService({ action: 'payment.create', orderId, requestId })` returns `{ attemptId, orderId, state, providerState, updatedAt, requestPayment?, idempotentReplay }`.
- `orderService({ action: 'payment.query', orderId?, attemptId? })` returns `{ attemptId, orderId, state: 'PENDING'|'CONFIRMED'|'FAILED', providerState, updatedAt }`.
- `convergeByOutTradeNo(outTradeNo, providerFact, 'payment-notify')` is called only after notification signature verification and AES-GCM decryption from the original raw HTTP body.
- `payment_attempts` has unique `attemptId` and `outTradeNo`; `orders.paymentAttemptId` is the transactional lock for the active or unknown attempt.

### 3. Contracts

- `payment.create` requires an owned, unexpired `PENDING_PAY` order and a stable `requestId`. A retry of the same key returns the original attempt, including after the order is already `PAID`.
- At most one `CREATING` or `PREPAY_READY` attempt may exist for an order. Different concurrent request IDs converge on the order's locked attempt.
- A provider fact contains `state`, `outTradeNo`, `appId`, `mchId`, `amountCents`, `currency`, and, for success, `transactionId`; `successTime` is optional but validated when present.
- `CONFIRMED` and `FAILED` are terminal. Pending or late provider facts cannot move a terminal attempt backward.
- Query and notification share one transactional convergence path. Attempt confirmation, order `PAID`, status history, goods sales count, notification, and outbox effects commit together and occur exactly once.
- Public order and payment DTOs must not expose the provider transaction ID, the internal order payment lock, merchant secrets, secret references, or raw provider payloads.
- `payOrder()` always queries the server after `wx.requestPayment`, including local success, cancel, failure, and timeout. Page lifecycle/version guards discard stale responses after hide/unload or a newer request.
- Production requires `FEATURE_PAYMENT_ENABLED=true`, `WECHAT_PAY_MODE=production`, `WECHAT_PAY_VERIFY_MODE=public_key`, `WECHAT_PAY_APP_ID`, `WECHAT_PAY_MCH_ID`, `WECHAT_PAY_MCH_CERT_SERIAL_NO`, `WECHAT_PAY_MCH_PRIVATE_KEY_REF`, `WECHAT_PAY_API_V3_KEY_REF`, `WECHAT_PAY_PUBLIC_KEY_ID`, `WECHAT_PAY_PUBLIC_KEY_REF`, and a canonical HTTPS `WECHAT_PAY_NOTIFY_URL`. Missing or invalid configuration fails closed and never falls back to the test adapter.

### 4. Validation & Error Matrix

| Condition | Code / behavior |
| --- | --- |
| Payment disabled, missing production config, or unresolved secret | `PAYMENT_DISABLED`, `PAYMENT_CONFIG_INVALID`, or `PAYMENT_SECRET_UNAVAILABLE`; no new attempt/provider call |
| Foreign/missing attempt or order | `FORBIDDEN` or `PAYMENT_NOT_FOUND` |
| Expired, non-payable, or invalid amount order | `ORDER_EXPIRED`, `ORDER_NOT_PAYABLE`, or `INVALID_ORDER_AMOUNT` |
| Invalid/expired WeChat signature, malformed response, AES-GCM failure, or non-HTTPS notify URL | reject/fail closed; do not trust or persist the provider payload as a payment fact |
| Provider identity, amount, currency, trade number, transaction ID, or order state mismatch | record a redacted security event, require manual review, and do not produce `PAID` or downstream side effects |
| Provider query unavailable after client result | return authoritative `PENDING`; never infer `CONFIRMED` from `wx.requestPayment` |
| Duplicate or out-of-order verified facts | return the authoritative terminal result; do not duplicate history, sales, notifications, or outbox rows |

### 5. Good / Base / Bad Cases

- Good: notification and active query report the same successful transaction concurrently; one transaction confirms the order and all effects appear once.
- Base: a user cancels the WeChat sheet; the page queries the server and renders `CANCELLED` only when the authoritative attempt is still pending.
- Bad: write `PAID` after the local success callback, create another active attempt for a new request ID, accept a decrypted body before verifying its signature, or downgrade production to the test adapter.

### 6. Tests Required

- Assert same-key replay before and after confirmation, different-key concurrent creation, order-lock recovery, and unique attempt/trade-number indexes.
- Assert `CONFIRMED`/`FAILED` never regress and query/notification races create exactly one history entry, sales increment, notification, and outbox event.
- Assert signature timestamp/headers, RSA and AES tampering, response field types/lengths, provider identity/amount/currency/transaction mismatch, and redacted rejection audit behavior.
- Assert production secret references and RSA key types fail closed without leaking secret material; explicit test mode remains distinguishable.
- Assert the mini-program queries after every `wx.requestPayment` outcome and ignores stale lifecycle responses.
- Verify developer-tool compilation, controlled test-adapter checkout, raw-body HTTP callback binding, and a small real-device payment before enabling production.

### 7. Wrong vs Correct

#### Wrong

```js
wx.requestPayment({
  ...requestPayment,
  success: () => updateOrder({ orderId, status: 'PAID' })
});
```

#### Correct

```js
const attempt = await createPayment({ orderId, requestId });
await requestPaymentIfPresent(attempt.requestPayment).catch(() => undefined);
const result = await queryPayment({ orderId, attemptId: attempt.attemptId });
renderAuthoritativePaymentState(result);
```

## Scenario: Whole-order refund convergence

### 1. Scope / Trigger

- Apply whenever a customer requests a whole-order refund, an administrator reviews or retries it, the provider is queried or sends a notification, fulfillment is advanced, or refund state is rendered in the mini-program.
- The refund aggregate is independent from the fulfillment status. Only a verified provider fact may complete a refund.

### 2. Signatures

- `orderService({ action: 'refund.request', orderId, requestId, reason? })` creates or replays the owned refund request.
- `orderService({ action: 'refund.detail', orderId })` returns the customer-safe refund DTO for an owned order.
- `orderService({ action: 'refund.staffList', status?, cursor?, limit? })` returns a role-protected administrator page; the action name is retained for compatibility.
- `orderService({ action: 'refund.review', refundId, decision: 'approve'|'reject', requestId, expectedVersion, reason? })` performs an actor-bound, optimistic-lock review.
- `orderService({ action: 'refund.retry', refundId, requestId, expectedVersion })` retries a failed provider operation with the existing `outRefundNo`.
- `orderService({ action: 'refund.query', refundId })` queries and transactionally converges a provider fact.
- Provider adapters implement `createWholeRefund({ outTradeNo, transactionId, outRefundNo, amountCents, totalCents, currency, reason, notifyUrl })` and `queryByOutRefundNo(outRefundNo)`.

### 3. Contracts

- Refund states are `NONE -> REQUESTED -> PROCESSING -> SUCCEEDED`, `REQUESTED -> REJECTED`, and `PROCESSING -> FAILED -> PROCESSING`. `SUCCEEDED` is terminal; verified provider `ABNORMAL` or `CLOSED` becomes `FAILED`; timeout or unknown remains `PROCESSING`.
- `REQUESTED`, `PROCESSING`, and `FAILED` pause fulfillment. `REJECTED` resumes it, while `SUCCEEDED` blocks it permanently. Never rewrite the main order fulfillment status to represent refund progress.
- A customer may request a refund only for an owned `PAID`, `BAKING`, `READY_FOR_PICKUP`, `SHIPPING`, or `FINISHED` order inside `REFUND_AFTER_SALES_DAYS`. Amount, currency, merchant, trade number, transaction ID, and ownership come from authoritative order/payment records.
- `refunds.orderId` and `orders.refundId` form one transactionally validated link, and `orders.refundStatus` must equal `refunds.status` before any transition, point correction, audit, or outbox side effect. A broken link fails closed.
- `outRefundNo` is canonical and stable across retries. Provider submission acceptance is not success; only a verified callback or query fact whose merchant, trade/refund numbers, transaction ID, amount, total, and currency all match may produce `SUCCEEDED`.
- Duplicate notifications, queries, administrator requests, and provider facts are idempotent. Administrator idempotency includes the actor; provider convergence keys use the verified fact hash so identical facts do not advance version or duplicate audit/outbox effects.
- On success, reverse points only from one positive `order_award` ledger owned by the same user and order, using a unique `refund_correction` ledger. Missing, duplicate, foreign, or malformed award data is an audited no-op. Do not restore sales, cart items, or vouchers.
- Public customer DTOs expose presentation state only and never provider IDs, merchant secrets, raw payloads, internal evidence hashes, administrator notes, or security records. Page lifecycle/version guards discard stale refund responses and prevent overlapping refund/payment modals.
- Legacy order status `REFUND_REQUESTED` migrates to a paused request and never implies success. Refund amounts are positive integer cents.
- Production creation requires `FEATURE_REFUND_ENABLED=true`, `WECHAT_REFUND_MODE=production`, a canonical HTTPS `WECHAT_REFUND_NOTIFY_URL`, valid `REFUND_AFTER_SALES_DAYS`, and the production WeChat Pay credentials defined in the payment scenario. Missing configuration fails closed; `WECHAT_REFUND_MODE=test` is test-only.

### 4. Validation & Error Matrix

| Condition | Code / behavior |
| --- | --- |
| Refund feature disabled or production configuration invalid | `REFUND_DISABLED` / `REFUND_CONFIG_INVALID`; no refund/provider call |
| Foreign customer order/refund or missing unique administrator role | `REFUND_FORBIDDEN`; reveal no foreign resource details |
| Ineligible fulfillment/payment state or expired window | `REFUND_NOT_ELIGIBLE` / `REFUND_WINDOW_EXPIRED` |
| Existing refund for the same order | Same-key replay returns it; conflicting creation returns `REFUND_ALREADY_EXISTS` |
| Version/state mismatch or broken order-refund link | `REFUND_STATE_CONFLICT`; no refund, points, audit, or outbox mutation |
| Invalid signature/timestamp/ciphertext/response | `REFUND_SIGNATURE_INVALID`, `REFUND_TIMESTAMP_INVALID`, `REFUND_DECRYPTION_FAILED`, or `REFUND_RESPONSE_INVALID`; record redacted security evidence and reject |
| Provider identity, amount, currency, or transaction mismatch | `REFUND_FACT_MISMATCH`; preserve non-success state for manual review |
| Provider timeout or unknown state | Keep authoritative `PROCESSING`; query later with the same `outRefundNo` |
| Verified `ABNORMAL` or `CLOSED` | Move `PROCESSING` to `FAILED`; allow actor-bound retry |
| Duplicate verified fact or terminal replay | Return authoritative state without new version, history, points, audit, or outbox effects |

### 5. Good / Base / Bad Cases

- Good: callback and administrator query report the same verified success concurrently; one transaction marks both aggregates `SUCCEEDED`, corrects the original points once, and emits one audit/outbox result.
- Base: provider submission is accepted but its result is not yet known; the refund remains `PROCESSING`, fulfillment stays paused, and later query converges it.
- Bad: trust client money, mark success from HTTP acceptance, allocate a new refund number on retry, let a broken aggregate link mutate points, or treat legacy `REFUND_REQUESTED` as completed.

### 6. Tests Required

- Assert eligibility, owner isolation, after-sales window boundaries, positive integer cents, same-key request replay, and one refund per order.
- Assert all legal/illegal transitions, optimistic version checks, actor-bound review/retry idempotency, stable `outRefundNo`, and fulfillment pause/resume/block behavior.
- Assert callback/query races, repeated fact hashes, terminal monotonicity, provider timeout/unknown/failure mapping, and exactly-once history/audit/outbox effects.
- Assert merchant/trade/refund/transaction/amount/total/currency mismatch, signature/timestamp/AES/response tampering, redacted security records, and broken aggregate links fail closed.
- Assert points correction requires a unique positive award for the same user/order and otherwise performs an auditable no-op without restoring sales, carts, or vouchers.
- Assert customer DTO redaction, role-protected administrator APIs, lifecycle stale-response guards, migration of legacy refund states, indexes, and production configuration fail-closed behavior.

### 7. Wrong vs Correct

#### Wrong

```js
const providerResult = await createRefund(event);
await orders.doc(event.orderId).update({ status: 'REFUNDED' });
await refunds.doc(event.refundId).update({ status: providerResult.accepted ? 'SUCCEEDED' : 'FAILED' });
```

#### Correct

```js
const refund = await loadAndValidateLinkedRefund(refundId, expectedVersion);
await commitProcessingWithStableOutRefundNo(refund, requestId, actor);
await submitWholeRefund(refund); // acceptance is still PROCESSING
const fact = await queryOrVerifyNotification(refund.outRefundNo);
await convergeVerifiedRefundFactTransactionally(refund._id, fact);
```

## Scenario: Administrator operations workbench

### 1. Scope / Trigger

- Apply when exposing operations-workbench capability discovery, administrator order list/detail, fulfillment advancement, or the existing compatible `staff.*` and `refund.staffList` actions in the mini-program.
- Customer ownership, administrator authorization, and verified payment-provider callbacks are separate trust boundaries; never reuse one boundary's authorization result for another.

### 2. Signatures

- `orderService({ action: 'staff.capabilities' })` returns `{ staffEnabled, canUseStaffWorkbench, role: 'admin'|null }`; legacy `staff` records receive no capability.
- `orderService({ action: 'staff.orderList', status?, cursor?, pageSize? })` returns `{ orders, hasMore, nextCursor }`.
- `orderService({ action: 'staff.orderDetail', orderId })` returns `{ order }` with the fulfillment-only detail projection.
- `orderService({ action: 'staff.orderAdvance', orderId, requestId, expectedVersion })` returns `{ order, idempotent }`.
- Existing `refund.staffList`, `refund.review`, and `refund.retry` actions pass through the same outer administrator guard; `refund.query` and provider convergence do not.
- `orders` administrator queries use `(updatedAt DESC, _id DESC)` and, when filtered, `(status ASC, updatedAt DESC, _id DESC)`.

### 3. Contracts

- Administrator identity comes only from the trusted cloud context. Reject event fields `_openid`, `openid`, `OPENID`, `role`, `isAdmin`, or `actor`, and record only redacted security evidence.
- Authorization requires exactly one `roles` record for the current openid whose role is `admin`. `FEATURE_STAFF_ENABLED` must equal the literal string `true`; missing or false fails closed.
- Capability discovery does not reveal the feature flag to a non-admin caller: it returns all capabilities false and `role: null`. For an administrator, authorization checks the unique role before returning the compatible `STAFF_DISABLED` code.
- List cursors bind the status filter and the complete descending sort key. Summary DTOs exclude address, phone, coordinates, openid, payment payloads, and internal audit fields. Detail DTOs add only item details and fulfillment-required receiver name, phone, and formatted address.
- The client never submits the next status. The server derives it from authoritative `fulfillmentType + status`, rereads the order in a transaction, compares `expectedVersion`, increments the version, and writes history, notification intent, idempotency evidence, and audit exactly once.
- Administrator advancement idempotency is bound to actor plus `requestId`; a replay returns the original transition result even if the order advanced again later. `REQUESTED`, `PROCESSING`, `FAILED`, and `SUCCEEDED` refund states block advancement. Completing fulfillment does not increment sales again.
- The hidden workbench entry is rendered only after a current capability response. Hide/unload, a newer capability request, or access revocation invalidates pending page actions and clears fulfillment PII; stale responses cannot mutate the new session.

### 4. Validation & Error Matrix

| Condition | Code / behavior |
| --- | --- |
| Missing, duplicate, unsupported, or forged administrator identity | `STAFF_FORBIDDEN`; no resource details or feature state disclosed |
| Workbench feature unset or disabled after valid role lookup | `STAFF_DISABLED`; no administrator write occurs |
| Invalid page size/status or client-supplied target status | `INVALID_ARGUMENT` |
| Malformed cursor or cursor reused with another filter | `INVALID_CURSOR`; restart the list |
| Missing order in an administrator request | `STAFF_ORDER_NOT_FOUND`; database transport errors propagate instead of masquerading as not-found |
| Version mismatch, illegal transition, or blocking refund state | `STAFF_ORDER_STATE_CONFLICT`; transaction has no partial effects |
| Same actor and request ID replay | Return the original result with `idempotent: true`; no duplicate effects |
| Role revoked while the page is open | Next capability/action fails closed; hide the entry, exit the workbench, clear detail PII |

### 5. Good / Base / Bad Cases

- Good: an administrator advances a delivery order with the current version; one transaction updates status/history/version and emits one notification and audit record.
- Base: the same actor retries the same request after a timeout and receives the first transition result without another status change.
- Bad: trust `event.role` or `event.nextStatus`, expose full addresses in list rows, reveal a disabled workbench feature to customers, gate provider callbacks with the workbench flag, or let a stale action response repopulate cleared PII.

### 6. Tests Required

- Assert unique-role lookup, customer/duplicate/revoked roles, fail-closed feature configuration, forged identity fields, and capability non-disclosure.
- Assert both pickup and delivery transition paths, server-derived next status, optimistic conflict, every blocking refund state, actor-bound replay after later transitions, and exactly-once history/notification/audit effects without another sales increment.
- Assert stable filtered/unfiltered cursor paging, cursor/filter binding, database error propagation, summary/detail DTO allowlists, and index declaration/deployment-manifest parity.
- Assert service response validation, hidden-entry capability races, four remote states, deduplicated pagination, access revocation, action epoch invalidation, and detail PII cleanup on hide/unload.
- Before production, verify customer/admin roles, legacy staff denial, flag on/off, both fulfillment paths, refund actions, and role revocation in WeChat Developer Tools; create the declared CloudBase indexes and enable the feature only as an explicitly authorized rollout step.

### 7. Wrong vs Correct

#### Wrong

```js
if (event.role === 'staff') {
  await orders.doc(event.orderId).update({ data: { status: event.nextStatus } });
}
```

#### Correct

```js
const identity = await authorizeFromCloudContext(openid, process.env.FEATURE_STAFF_ENABLED);
await advanceOrderTransactionally({
  identity,
  orderId: event.orderId,
  requestId: event.requestId,
  expectedVersion: event.expectedVersion
}); // transaction rereads state and derives the sole legal next status
```
