# Operations Workbench Management Contracts

## 1. Scope / Trigger

Use this contract when changing the single-store business configuration, administrator invitations, administrator revocation, or protected operations pages. Roles are customer, admin and super_admin. Both administrator roles can operate the store. Only super_admin may list administrators, manage invitations or revoke an ordinary admin. Redeeming an invitation grants only admin.

## 2. Signatures

- `storeConfigService.getPublic()` returns the customer-safe effective configuration.
- `storeConfigService.getAdmin()` requires the runtime caller to be an administrator.
- `storeConfigService.update({ expectedVersion, config })` performs a full-document CAS update.
- `adminRoleService.list()` returns masked administrator and invitation DTOs.
- `adminRoleService.createInvite({ displayName })` returns a 24-hour code once.
- `adminRoleService.revokeInvite({ inviteId, expectedVersion })` performs a state/version transition.
- `adminRoleService.redeemInvite({ code, confirmed })` binds the runtime caller's OPENID.
- `adminRoleService.revokeAdmin({ adminId, expectedVersion, reason })` demotes another administrator with CAS.
- `orderService.create({ ..., storeConfigVersion })` rejects a stale effective configuration.
- Database singletons and records: `store_configs/primary`, `roles`, `admin_invites`, and the shared audit collection.

## 3. Contracts

- Identity always comes from `cloud.getWXContext().OPENID`. Reject identity/role/actor fields supplied by the client.
- Store configuration contains business fields only. Map, payment, and other deployment secrets never appear in documents, DTOs, logs, or audit details.
- A missing `store_configs/primary` is compatibility version `0`; the first update must use `expectedVersion: 0`. Later writes compare and increment the stored version atomically.
- Quotes and order creation carry `configVersion`. Creation re-reads configuration inside the order transaction; an idempotent replay may return the existing order before applying the current-version check.
- Orders keep immutable store, fulfillment, distance, and fee snapshots. Later configuration changes never rewrite historical orders.
- Invitation plaintext is returned only by `createInvite`. Persist only a cryptographic digest and a non-sensitive hint. Redemption uses only the authenticated caller's OPENID and consumes the invite once.
- Administrator revocation re-reads actor and target in one transaction, compares `expectedVersion`, forbids self-revocation, and requires another active administrator to remain. Demote to `customer`; do not delete the role document.
- Protected pages re-check capabilities on `onShow`, clear protected state on `onHide`/`onUnload`, and use a monotonically increasing request generation so an old response cannot repopulate cleared or newer state.

## 4. Validation & Error Matrix

| Condition | Required behavior |
| --- | --- |
| Caller is not an administrator | `FORBIDDEN`, no protected data |
| Client submits identity/role/actor fields | reject before mutation |
| Both pickup and delivery are disabled | store validation error |
| Delivery enabled without valid coordinates | store validation error |
| Store `expectedVersion` differs | `STORE_CONFIG_CONFLICT`, no partial write |
| Order configuration version differs | `STORE_CONFIG_CHANGED`, no order creation |
| Invite is expired, revoked, or redeemed | stable terminal-state error |
| Invite/revoke target version differs | conflict error, no state change |
| Administrator targets self | `CANNOT_REVOKE_SELF` |
| Revocation would leave no administrator | `LAST_ADMIN_PROTECTED` |
| Async response generation is stale | ignore response and do not call `setData` |

## 5. Good / Base / Bad Cases

- Good: two administrators edit version 4; the first save creates version 5 and the second receives a conflict and reloads.
- Base: no store document exists; customer reads compatibility defaults, then the first administrator save creates version 1.
- Good: a customer redeems an active invite once and becomes an administrator; another redemption of the same code fails.
- Bad: trust a client OPENID, accept a revocation without the target version, delete a role record, expose an invite digest, or let a hidden page's old request restore administrator data.

## 6. Tests Required

- Store core tests assert complete validation, at least one fulfillment method, hour boundaries, and sanitized public DTOs.
- Store service tests assert version-0 creation, CAS conflict, version increment, and an audit write in the same transaction.
- Order tests assert dynamic hours/fees/radius, stale and omitted nonzero versions, and immutable order snapshots.
- Administrator tests assert identity-field rejection, code hashing, 24-hour expiry, one-time redemption, invite CAS, administrator CAS, self/last-admin protection, demotion, and masked DTOs.
- Page contract tests assert direct-access denial, confirmation flows, request-generation checks, and protected-state clearing.
- Full repository tests, JavaScript syntax checks, JSON parsing, and cloud-function dependency checks must pass before deployment.

## 7. Wrong vs Correct

Wrong: authorize a management mutation from `event.openid`, then update the target by ID without re-reading its version.

Correct: derive the actor from the cloud runtime, reject client identity fields, and inside one transaction re-read the actor and target, compare `expectedVersion`, validate invariants, mutate, and append a masked audit record.

Wrong: guard async callbacks only with `_active`; after hide then show, an older request can observe `_active === true` and overwrite the newer response.

Correct: increment a request generation on every load and invalidation, capture it per request, and apply results only when both active and generation-current.
