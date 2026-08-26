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

`redeem` requires a valid `scoreItemId` and bounded `requestId`; it returns a benefit code, remaining integer balance, status, and expiry. `redeemBenefit` requires an admin/staff operator and a benefit code. `adjust` requires an admin, target openid, non-zero bounded integer delta, and an audit reason.

## Invariants

1. Redemption runs in one transaction: balance deduction, stock decrement, score log, benefit creation, and idempotency record either all commit or all roll back.
2. A retry by the same owner and request ID returns the stored successful result without another deduction. Unique indexes are required in deployment.
3. Ownership is taken from `cloud.getWXContext().OPENID`; event-provided openids are ignored. Benefit lists are owner-scoped.
4. A benefit is redeemable only while effectively `ACTIVE` and before `expiresAt`; successful redemption changes it to `USED`. Concurrent redemption must be rejected by a conditional update/transaction conflict.
5. Expiry defaults to 30 days when the store item has no future expiry. Status is evaluated lazily as `EXPIRED` for reads.
6. Roles are enforced server-side: staff may redeem benefits; only admins may adjust scores. Logs contain hashed operator identifiers, never raw openids.

## Error contract

Use stable codes such as `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_ARGUMENT`, `ITEM_UNAVAILABLE`, `OUT_OF_STOCK`, `INSUFFICIENT_SCORES`, `BENEFIT_NOT_FOUND`, `BENEFIT_UNAVAILABLE`, and `REDEEM_FAILED`. Do not expose database errors or sensitive identifiers to clients.

## Good / bad examples

Good: read the authenticated user in the transaction, verify current balance and stock, then write all ledger records together; retry with the same request ID returns the original code.

Bad: trust a client-supplied balance, decrement stock outside the transaction, or allow a second operator to update an already-used benefit based only on a pre-read status.

## Verification

Unit tests cover normalization, request IDs, expiry, and adjustment validation. Before release run `npm test`, `node --check` for changed functions, JSON parsing for new schemas, and a CloudBase/real-device smoke test covering duplicate redemption, insufficient points, stock exhaustion, staff/admin roles, and cross-account isolation.
