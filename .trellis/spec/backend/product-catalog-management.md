# Product Catalog Management Contract

## 1. Scope / Trigger

Use this contract whenever code creates, edits, publishes, lists, or renders cake products, or changes the product image and specification model. It covers `catalogAdminService`, `getGoodsDetail`, the `goods` collection, management pages, and the customer detail purchase flow.

## 2. Signatures

```js
wx.cloud.callFunction({
  name: 'catalogAdminService',
  data: { action, ...payload }
})
```

| Action | Payload | Success data |
| --- | --- | --- |
| `list` | `{ status?, keyword?, cursor?, pageSize? }` | `{ items, hasMore, nextCursor }` |
| `get` | `{ goodsId }` | `{ product }` |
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

Every management action derives identity from `cloud.getWXContext().OPENID`. Exactly one `roles` record must exist for that openid and its role must be `admin`. Client-supplied identity, role, status, counters, version, timestamps, or other unknown fields are rejected. New products are always created with `status: 0`; status changes are a separate version-checked operation.

`specConfig` contains exactly these seven keys: `size`, `filling`, `card`, `candle`, `mention`, `packaging`, and `cream`. Every group contains 1-30 unique non-empty options. Only `size`, `packaging`, and `cream` may use `{ name, priceCents }`; the other groups contain strings and cannot carry a surcharge. Legacy yuan prices are accepted only when conversion to integer cents is lossless.

`imageUrl` is required and `detailImageUrls` contains zero to two unique values. Management writes accept only cloud file IDs from the current environment under `product-images/`; missing environment identity fails closed. Public detail reads query `_id + status: 1`, return a whitelist projection, normalize missing legacy detail images to `[]`, and never expose management fields.

`update` and `setStatus` compare `expectedVersion` inside a transaction and increment the stored version. Publishing reruns the complete product, specification, price, and image validation against the current stored record.

The customer detail page builds `[imageUrl, ...detailImageUrls]` and uses a manual swiper without autoplay. Add-to-cart and buy-now share an immutable submission snapshot and the existing `syncCart` contract. Buy-now navigates only with the returned `cartItemId`; an old success response without an ID may perform one read-only `getCartList` lookup by the exact goods/spec snapshot and must never call `syncCart` a second time.

## 4. Validation & Error Matrix

| Condition | Required result |
| --- | --- |
| Missing openid | `UNAUTHENTICATED` |
| Missing, duplicate, customer, or legacy staff role | `STAFF_FORBIDDEN` |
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
- Bad: a client submits `role: 'admin'`, `status: 1`, an eighth specification group, a surcharge on `card`, or a cloud file from another environment; the service rejects the intent without writing.
- Resilience: a page hidden during upload, status change, or purchase submission invalidates the old lifecycle sequence so the eventual response cannot overwrite a newly shown page.

## 6. Tests Required

- Assert every management action rejects missing/duplicate/non-admin roles and forged authority fields, while one admin succeeds.
- Assert create always stores `status: 0`; update/status operations reject stale versions and publish revalidates the stored product.
- Assert all three normalizers reject missing/extra/duplicate spec groups, duplicate options, disallowed surcharge objects, non-integer cents, and lossy legacy prices.
- Assert images are current-environment `product-images/` file IDs, unique, and limited to one main plus two detail images; missing environment identity rejects writes.
- Assert public detail returns only `status: 1`, uses a whitelist projection, and rejects malformed stored specifications.
- Assert management pagination binds its cursor to the submitted filter snapshot and ignores stale lifecycle responses.
- Assert detail submission freezes goods/spec/quantity, blocks edits and duplicate taps, uses the returned cart ID, and performs at most one read-only compatibility lookup.
- Parse schemas, indexes, `app.json`, and cloud-function package manifests; run task JS through `node --check` and the repository test suite.

## 7. Wrong vs Correct

### Wrong

```js
// Client authority, mutable page state, and a matching prefix are not trusted evidence.
await saveProduct({ ...event.product, status: event.status, role: event.role });
const cartItem = await syncCart(this.data.selectedSpec);
```

### Correct

```js
const openid = cloud.getWXContext().OPENID;
await requireUniqueAdmin(openid);
const product = normalizeProduct(event.product, { envId: cloud.getWXContext().ENV });
await createProduct({ ...product, status: 0 });

const snapshot = freezePurchaseIntent(goodsId, selectedSpec, quantity);
const result = await syncCart(snapshot);
```
