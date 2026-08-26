# Observability and Pagination Contracts

## Structured logs

Cloud functions use the shared observability helper for operational logs. Each entry may contain only the service, action, request/user hash, duration, and a bounded error code. Raw events, openids, phone numbers, addresses, payment data, and user-entered text must never be logged.

Error responses remain stable objects with `success: false`, a machine-readable `code`, and a user-safe `errMsg`. Internal exception details belong only in the sanitized `errorCode` field.

## Cursor pagination

List endpoints accept an optional integer `pageSize` (1–50, default 20) and opaque `cursor`. Invalid values return `INVALID_QUERY` or `INVALID_CURSOR`; they must not silently fall back to the first page.

Successful list responses use this shape:

```js
{ items: [], nextCursor: null, hasMore: false }
```

The cursor encodes the complete stable sort key. Endpoints must apply an explicit deterministic order and fetch one extra row to calculate `hasMore`. Clients guard concurrent loads, keep separate initial/load-more state, merge by stable identifiers, and stop requesting when `hasMore` is false.

## Verification

- `npm test`
- `node --test cloudfunctions/_shared/observability.test.js cloudfunctions/benefitService/test/core.test.js`
- `git diff --check`
