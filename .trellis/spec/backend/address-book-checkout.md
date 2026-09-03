# Address Book and Checkout Contract

## Scenario: Saved and temporary delivery addresses

### 1. Scope / Trigger

- Apply this contract whenever address-book CRUD, delivery quoting, or delivery-order creation is changed.
- The client submits user intent only. Ownership, current address contents, and the order snapshot are authoritative only after server-side resolution.

### 2. Signatures

- `addressService({ action: "list" })`
- `addressService({ action: "get", addressId })`
- `addressService({ action: "create", address, isDefault })`
- `addressService({ action: "update", addressId, expectedVersion, address, isDefault })`
- `addressService({ action: "remove", addressId, expectedVersion })`
- `addressService({ action: "setDefault", addressId, expectedVersion })`
- `orderService({ action: "create", fulfillmentType: "delivery", addressId, ... })` for a saved address.
- `orderService({ action: "create", fulfillmentType: "delivery", address, ... })` for a one-time address.
- `addresses` documents contain `_openid`, normalized address fields, `isDefault`, `version`, `createdAt`, and `updatedAt`.
- Required composite index: `owner_default_updated_id` on `_openid ASC, isDefault DESC, updatedAt DESC, _id DESC`.

### 3. Contracts

- Identity comes only from `cloud.getWXContext().OPENID`; never accept `_openid` from an event.
- `address` contains `name`, `phone`, `province`, `city`, `district`, optional `street`, `detail`, and optional `{ latitude, longitude }` coordinates.
- Text is trimmed on the server. Limits are: name 1-40, phone 1-20 before validation, province/city/district 1-30, street 0-60, detail 2-120.
- Phone must match `^1[3-9]\\d{9}$`. Coordinates must be finite and within latitude `[-90, 90]` and longitude `[-180, 180]`.
- A user may store at most 10 addresses and at most one may be default. The first address becomes default. Deleting the default selects the most recently updated remaining address.
- Mutations of existing addresses require `expectedVersion`; a successful mutation increments `version`.
- A saved-address order request sends only `addressId`. `orderService` must resolve it by `_id + OPENID`, re-check it inside the create transaction, and reject a changed version.
- A temporary-address order request sends `address` and must pass the same server validation.
- The order stores a detached `addressSnapshot`; later address-book edits or deletion must not change historical orders.
- Changing address or fulfillment mode invalidates any in-flight quote. A late response from the old quote must not restore route state.
- No production log may contain recipient name, full phone, detailed address, OPENID, or the complete request object.

### 4. Validation & Error Matrix

| Condition | Error code |
| --- | --- |
| OPENID missing | `UNAUTHENTICATED` |
| Missing/invalid/overlong field or coordinates | `INVALID_ARGUMENT` |
| Mainland phone format invalid | `INVALID_PHONE` |
| Address missing or owned by another user | `ADDRESS_NOT_FOUND` |
| Creating an 11th saved address | `ADDRESS_LIMIT_EXCEEDED` |
| `expectedVersion` stale or address changed during order creation | `VERSION_CONFLICT` |
| Unsupported action | `FORBIDDEN_ACTION` |
| Idempotent order ID resolves to another owner | `FORBIDDEN` |

### 5. Good/Base/Bad Cases

- Good: the client submits an owned `addressId`; the server resolves its latest fields and stores an independent snapshot.
- Base: the user submits a validated one-time address; it is used for the order without being added to `addresses`.
- Bad: the client copies fields from a saved address into the create-order request to bypass ownership or freshness checks.
- Bad: a stale quote response updates the route after the user switches addresses.

### 6. Tests Required

- Unit: validation boundaries, invalid phone, missing administrative region, overlong fields, and 10-address limit.
- Isolation: another OPENID cannot list, get, update, delete, set default, or order with the address.
- Transaction: first/default behavior, concurrent default changes, deletion replacement, and stale `expectedVersion`.
- Order integration: saved `addressId`, temporary address, changed address during transaction, detached snapshot, and idempotent replay ownership.
- Page integration: user-click-only `wx.chooseAddress`, selection return, saved versus temporary payload, quote invalidation, loading/error/retry/submitting states.

### 7. Wrong vs Correct

#### Wrong

```js
// Trusts client-owned address fields and makes historical orders mutable in meaning.
const order = { addressSnapshot: event.address };
```

#### Correct

```js
// Resolve by both identity and ID, then copy normalized fields into the order.
const saved = await ownedSavedAddress(event.addressId, openid, transaction);
const order = { addressSnapshot: { ...saved } };
```

