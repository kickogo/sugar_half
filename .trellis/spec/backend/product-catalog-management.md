# Product Catalog Management Contract

## 1. Scope / Trigger

Use this contract whenever code creates, edits, publishes, lists, or renders cake products, or changes the product image and specification model. It covers `catalogAdminService`, `getGoodsDetail`, the `goods` collection, management pages, and the customer detail purchase flow.

It also applies when deploying or smoke-testing `catalogAdminService`: the WeChat runtime may inject top-level `userInfo` and `tcbContext`, and deployment evidence must come from the active online function plus a real invocation rather than a CLI success message alone.

## 2. Signatures

```js
wx.cloud.callFunction({
  name: 'catalogAdminService',
  data: { action, ...payload }
})
```

At the function boundary, the effective request is `{ action, ...payload, userInfo?, tcbContext? }`. `userInfo` and `tcbContext` are platform metadata only: validation ignores them, authorization never reads them, and persistence never stores them.

| Action | Payload | Success data |
| --- | --- | --- |
| `list` | `{ status?, category?, keyword?, cursor?, pageSize? }` | `{ items, hasMore, nextCursor }` |
| `batch` | `{ jobs: (update | setStatus)[] }` | `{ count }` |
| `get` | `{ goodsId }` | `{ product }` |
| `getPairings` | `{}` | `{ version, config, names }` |
| `savePairings` | `{ expectedVersion, config }` | `{ version, config, names }` |
| `create` | `{ product }` | `{ goodsId, status: 0, version: 1 }` |
| `update` | `{ goodsId, expectedVersion, product }` | `{ goodsId, status, version }` |
| `setStatus` | `{ goodsId, expectedVersion, status: 0 \| 1 }` | `{ goodsId, status, version }` |

```js
wx.cloud.callFunction({
  name: 'getGoodsDetail',
  data: { goodsId }
})
// => { success: true, data: { product } }
```

The management product payload contains `name`, integer `priceCents`, `imageUrl`, `detailImageUrls`, `category`, `desc`, boolean `isRecommend`, and `specConfig`. The stored record also owns `status`, `buyCount`, `version`, `createdAt`, and `updatedAt`.

## 3. Contracts

Both services return exactly one of `{ success: true, data }` or `{ success: false, code, errMsg }`.

Every management action derives identity from `cloud.getWXContext().OPENID`. Exactly one `roles` record must exist for that openid. The catalog candidate accepts `admin` and `super_admin`. Top-level `userInfo` and `tcbContext` are ignored because the WeChat runtime injects them; they are not authority and must not reach action payloads or stored records. Client-supplied `openid`, `_openid`, `role`, `isAdmin`, status, counters, version, timestamps, or any other unknown fields are rejected. New products are always created with `status: 0`; status changes are a separate version-checked operation.

`specConfig` contains seven base keys: `size`, `filling`, `card`, `candle`, `mention`, `packaging`, and `cream`. The catalog candidate in `backend/catalog` also supports a lower layer `filling2` immediately after `filling`. Both layers are independent string lists and both selections are mandatory if the lower layer exists. Single-layer records keep the seven-key structure. Every group contains 1-30 unique non-empty options. Only `size`, `packaging`, and `cream` may use `{ name, priceCents }`; the other groups contain strings and cannot carry a surcharge. Legacy yuan prices are accepted only when conversion to integer cents is lossless.

`imageUrl` is required and `detailImageUrls` contains zero to two unique values. Management writes accept only cloud file IDs from the current environment under `product-images/`; missing environment identity fails closed. Public detail reads query `_id + status: 1`, return a whitelist projection, normalize missing legacy detail images to `[]`, and never expose management fields.

`update` and `setStatus` compare `expectedVersion` inside a transaction and increment the stored version. Publishing reruns the complete product, specification, price, and image validation against the current stored record.

The customer detail page builds `[imageUrl, ...detailImageUrls]` and uses a manual swiper without autoplay. Add-to-cart and buy-now share an immutable submission snapshot and the existing `syncCart` contract. Buy-now navigates only with the returned `cartItemId`; an old success response without an ID may perform one read-only `getCartList` lookup by the exact goods/spec snapshot and must never call `syncCart` a second time.

A deployment is accepted only after the online function is `Active` and `Available`, its code/package size is consistent with a real bundle rather than a placeholder, and a real `catalogAdminService.list` call succeeds for an administrator. A deployment command reporting success is not sufficient evidence if platform state, uploaded code, or invocation disagrees.

Category filtering precedes pagination and is part of the cursor context. A batch contains 1–50 distinct product IDs. Each update or status change carries its own expected version and the transaction must roll back on any failure. Run `npm run check:catalog` for the combined catalog and club candidate. The old PostgreSQL deployment snapshot remains unchanged.

### Cart pairings

The catalog candidate stores `{ enabled, limit, rules }` in `store_configs/cart-pairings`, independently of `primary`. An absent document defaults to version 0, enabled, limit 3 and no rules. A save rechecks the administrator role and `expectedVersion` transactionally, then increments the version. Accept 1–8 items and up to 30 unique `{ goodsId, category }` pairs. New rules require listed goods. The `names` map includes only listed products.

`mp_getRecommendGoods({ scene: 'cart' })` uses only the caller's cart and up to 20 eligible paid orders from the latest five pages of 20 paid records. Rank unconditional rules (empty category), matching cart categories, eligible checkout add-ons, purchase preferences and hot products, in that order. Exclude cart duplicates and unavailable goods. Return public product fields only, with optional `addonPriceCents`. Disabled pairings return an empty array. Omit the scene to retain the legacy home response.

Keep category restrictions in effect when filling unused slots. Exclude demo and test orders, pending refunds and refunded orders from preferences. Count each product once per eligible order. Skip malformed prices and specifications, reading up to three pages of popular goods per scope. Cart and checkout must select the same first 20 listed add-on candidates before checking prices and specifications. Preserve this ordering in offline previews. See `test/cart-pairings.test.js` and `test/pairings-server.test.js`.

## 4. Validation & Error Matrix

| Condition | Required result |
| --- | --- |
| Missing openid | `UNAUTHENTICATED` |
| Missing, duplicate, customer, or legacy staff role | `STAFF_FORBIDDEN` |
| Explicit `openid`, `_openid`, `role`, or `isAdmin` authority field | `STAFF_FORBIDDEN` |
| Runtime-injected top-level `userInfo` or `tcbContext` | Ignore; never authorize from or persist it |
| Unknown action, field, invalid ID/filter/page size/version/status | `INVALID_ARGUMENT` |
| Invalid product text/category/shape | `INVALID_PRODUCT` |
| Missing, extra, duplicate, or malformed specification | `INVALID_SPEC` |
| Non-integer cents or lossy legacy price | `INVALID_PRICE` |
| Missing, duplicate, wrong-environment, wrong-path, or excess image | `INVALID_IMAGE` |
| Product missing | `GOODS_NOT_FOUND` |
| Stale expected version | `VERSION_CONFLICT` |
| Incomplete product requested for publishing | `PRODUCT_NOT_PUBLISHABLE` |
| Public detail missing or off shelf | `GOODS_UNAVAILABLE` |
| Unexpected SDK/database failure | `INTERNAL_ERROR` with a generic user-safe message |

## 5. Good / Base / Bad Cases

- Good: a unique administrator creates a complete product; the service stores it off shelf at version 1, then a version-checked publish makes it visible to `getGoodsDetail`.
- Base: an old product lacks `detailImageUrls` and `version`; reads normalize them to `[]` and `0`, and its first valid management write upgrades the record.
- Bad: a client submits `role: 'admin'`, `status: 1`, an unknown specification group, a surcharge on `card`, or a cloud file from another environment; the service rejects the intent without writing.
- Runtime base: WeChat injects `userInfo` and `tcbContext`; the same valid administrator request succeeds and neither field appears in the product record.
- Deployment bad: a CLI prints success but the online function contains a tiny placeholder or enters `UpdateFailed`; the release remains unverified and must be redeployed before smoke testing.
- Resilience: a page hidden during upload, status change, or purchase submission invalidates the old lifecycle sequence so the eventual response cannot overwrite a newly shown page.

## 6. Tests Required

- Assert every management action rejects missing/duplicate/non-admin roles and forged authority fields, while one admin succeeds.
- Cover pairing version conflicts, category matching, buyer isolation, cancelled or refunded orders and checkout price checks in `test/pairings-server.test.js` and `test/pairing-checkout.test.js`.
- Assert injected `userInfo` and `tcbContext` do not affect authorization or persistence, while explicit identity fields and unrelated unknown metadata still fail closed.
- Assert create always stores `status: 0`; update/status operations reject stale versions and publish revalidates the stored product.
- Assert all three normalizers reject missing/extra/duplicate spec groups, duplicate options, disallowed surcharge objects, non-integer cents, and lossy legacy prices.
- Assert images are current-environment `product-images/` file IDs, unique, and limited to one main plus two detail images; missing environment identity rejects writes.
- Assert public detail returns only `status: 1`, uses a whitelist projection, and rejects malformed stored specifications.
- Assert management pagination binds its cursor to the submitted filter snapshot and ignores stale lifecycle responses.
- Assert detail submission freezes goods/spec/quantity, blocks edits and duplicate taps, uses the returned cart ID, and performs at most one read-only compatibility lookup.
- Parse schemas, indexes, `app.json`, and cloud-function package manifests; run task JS through `node --check` and the repository test suite.
- After deployment, inspect online status/code metadata and invoke `catalogAdminService.list` with the real runtime metadata path; do not equate command completion with deployment acceptance.

## 7. Wrong vs Correct

### Wrong

```js
// Client authority, mutable page state, and a matching prefix are not trusted evidence.
const openid = event.userInfo.openId;
await saveProduct({ ...event.product, status: event.status, role: event.role });
const cartItem = await syncCart(this.data.selectedSpec);
```

### Correct

```js
const openid = cloud.getWXContext().OPENID;
await requireUniqueAdmin(openid);
const { userInfo, tcbContext, ...request } = event;
validateActionRequest(request);
const product = normalizeProduct(request.product, { envId: cloud.getWXContext().ENV });
await createProduct({ ...product, status: 0 });

const snapshot = freezePurchaseIntent(goodsId, selectedSpec, quantity);
const result = await syncCart(snapshot);
```


## Merchant size pricing and attribute groups

Size fields take absolute prices in yuan. Convert to integer cents first, preserve size order, and store the minimum as `priceCents` with the difference per size in `priceDeltaCents`. Display the sum on each size option. Packaging and cream keep their separate surcharges. Attribute groups store complete size prices and are copied into the draft. Never update existing products on group save or removal. Product duplication must create a new off-shelf record without transferring the original ID, version, recommendation flag or sales count.
