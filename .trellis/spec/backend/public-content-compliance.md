# Public Content Compliance Contract

## 1. Scope / Trigger

Use this contract whenever code reads or maintains public order notices, business licenses, customer-service contact details, or another reviewed public-content resource.

The boundary exists to prevent three failures: clients publishing content directly, non-public records leaking into public pages, and syntactically valid but missing cloud files being presented as real licenses.

## 2. Signatures

Cloud function:

```js
wx.cloud.callFunction({
  name: 'publicContentService',
  data: { action, ...payload }
})
```

Supported actions:

| Action | Access | Payload | Data result |
| --- | --- | --- | --- |
| `getPublicOverview` | Public | none | `{ customerServicePhone, businessHours }` |
| `getPublishedNotice` | Public | none | `{ notice: PublicNotice \| null }` |
| `getPublishedLicenses` | Public | none | `{ licenses: PublicLicense[] }` |
| `getAdminContent` | Admin | none | drafts, published notice, licenses |
| `saveNoticeDraft` | Admin | notice draft fields | `{ noticeId }` |
| `publishNotice` | Admin | `{ noticeId }` | `{ noticeId }` |
| `saveLicenseDraft` | Admin | license draft fields | `{ licenseId }` |
| `publishLicense` | Admin | `{ licenseId }` | `{ licenseId }` |
| `rejectLicense` | Admin | `{ licenseId, reviewRemark }` | `{ licenseId }` |

Database signatures:

```ts
type NoticeStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
type LicenseStatus = 'DRAFT' | 'PENDING' | 'PUBLISHED' | 'REJECTED';
type NoticeSection = { title: string; paragraphs: string[] };
type CloudFileId = `cloud://${string}`;
```

## 3. Contracts

Every action returns exactly one of:

```ts
type ApiResult<T> =
  | { success: true; data: T }
  | { success: false; code: string; errMsg: string };
```

Public notice output contains `noticeId`, `title`, `version`, structured `sections`, and `publishedAt`. Public license output contains `licenseId`, `subjectName`, `licenseName`, `imageFileId`, and `publishedAt`.

The service uses `cloud.DYNAMIC_CURRENT_ENV`; it does not require a hard-coded environment ID. Its deployment directory must include its own `package.json` with `wx-server-sdk`.

Admin authorization is derived only from `cloud.getWXContext().OPENID`. Exactly one `roles` record for that openid must exist and its `role` must equal `admin`. Client-provided role, openid, status, audit actor, and timestamps are never trusted.

Publish and reject operations update content and write a redacted `audit_events` record in the same transaction. Audit records use a hashed actor identifier and must not contain raw openid or submitted content.

`imageFileId` must both match the `cloud://` contract and resolve successfully through `cloud.getTempFileURL`. Format validation alone is insufficient.

## 4. Validation & Error Matrix

| Condition | Result |
| --- | --- |
| Unknown action | `INVALID_ACTION` |
| Missing server-side openid | `UNAUTHORIZED` |
| Missing, duplicate, non-admin role | `FORBIDDEN` |
| Invalid ID, text, section shape, phone, or cloud-file format | `INVALID_ARGUMENT` |
| Cloud license image cannot be resolved | `INVALID_ARGUMENT` for admin writes; omit record from public reads |
| Record missing | `NOT_FOUND` |
| State transition is no longer allowed | `STATE_CONFLICT` |
| Unexpected database or platform failure | `INTERNAL_ERROR` with a generic message |

Notice input limits are part of the contract: title 100 characters, version 40, at most 20 sections, at most 30 paragraphs per section, 1,000 characters per paragraph, and 20,000 total body characters.

License subject and license names are limited to 120 characters. Rejection remarks are limited to 200 characters. IDs are limited to 128 characters.

## 5. Good / Base / Bad Cases

- Good: an administrator saves a structured notice draft and publishes it; the former published notice becomes `ARCHIVED`, the new notice becomes `PUBLISHED`, and the transaction includes a redacted audit event.
- Base: no published notice or no accessible published licenses exist; public APIs return `null` or an empty array and the client displays an empty state.
- Bad: a client sends `role: 'admin'`, `status: 'PUBLISHED'`, or an invented `cloud://` ID; the service ignores client authority fields and rejects the inaccessible resource.
- Resilience: one malformed or inaccessible published license is skipped without failing the remaining public list.

## 6. Tests Required

- Assert all admin actions reject a missing openid, a non-admin role, duplicate role rows, and a forged client role.
- Assert notice publishing archives the previous version and rolls back both content and audit when any transactional write fails.
- Assert license save/publish rejects an inaccessible cloud file, not only an invalid string.
- Assert public reads include only `PUBLISHED` records and isolate malformed/inaccessible licenses.
- Assert audit events hash the actor and omit raw openid, notice body, license subject, and review content.
- Assert the client rejects malformed success payloads and maps stable service codes to safe user messages.
- Assert schema files, TypeScript interfaces, index manifests, `app.json`, and the cloud-function dependency boundary remain consistent.

## 7. Wrong vs Correct

### Wrong

```js
// Client authority and a matching string are not proof of authorization or existence.
if (event.role === 'admin' && event.imageFileId.startsWith('cloud://')) {
  await db.collection('licenses').add({ data: event });
}
```

### Correct

```js
const openid = cloud.getWXContext().OPENID;
await requireUniqueAdminRole(openid);
const input = validateLicenseIntent(event);
await requireAccessibleCloudFile(input.imageFileId);
await runTransaction(async tx => {
  await updateLicenseState(tx, input);
  await writeRedactedAudit(tx, openid, input.licenseId);
});
```

Public pages call the cloud function through the shared client service. They never write `notices`, `licenses`, or audit collections directly and never render arbitrary HTML from stored content.
