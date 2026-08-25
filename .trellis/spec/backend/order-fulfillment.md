# Order Fulfillment Contract

## 1. Scope / Trigger

Apply when creating, paying, expiring, listing, or fulfilling an order, or quoting delivery for the 木渎花样城 store. Clients submit intent only; the server owns totals, status, distance, ownership, and idempotency.

## 2. Signatures

- `orderService({ action: 'create'|'pay'|'cancel'|'confirmPickup'|'requestRefund'|'list'|'detail', ... })`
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
