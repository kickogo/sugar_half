# Profile and Account Settings Contracts

## 1. Scope and Trigger

This specification applies whenever code reads or updates the signed-in user's public profile, displays account settings, clears local project data, or creates/reads an account-deactivation request. It covers `cloudfunctions/accountService/`, `miniprogram/services/account.js`, profile/account-settings pages, the `users` collection, and `account_deactivation_requests`.

## 2. Signatures

The current frozen production snapshot exposes these actions. The profile-enhanced candidate additionally supports optional editable fields and a separate one-time phone-binding action:

- `getProfile` with no client-owned identity fields.
- `updateProfile` with `nickName`, `avatarUrl`, optional `gender`, `birthday`, `birthdayCalendar`, `region`, or `recommendations` in addition to `action`.
- `bindPhone` with only WeChat's short-lived `code` from `getPhoneNumber`. The server calls the official WeChat `cloud.openapi.phonenumber.getPhoneNumber` API, binds the returned number to the caller, and returns only `phoneMasked`. Full numbers and authorization codes are never logged, returned to the page, or accepted as client profile values.
- `getDeactivation` with no client-owned identity fields.
- `requestDeactivation` with no client-owned identity fields.

All cloud responses use `{ success: true, data }` or `{ success: false, code, errMsg }`. The original profile projection is `{ nickName, avatarUrl, memberStatus, scores }`. The versioned profile-enhanced candidate also returns `gender`, `birthday`, `birthdayCalendar`, `region`, `recommendations`, and `phoneMasked`. Deactivation records expose a stable status from `PENDING`, `PROCESSING`, `COMPLETED`, or `REJECTED`.

## 3. Contracts

- Identity MUST come from `cloud.getWXContext().OPENID`; never accept `_openid`, user id, scores, membership, or role from the client.
- Every user read/update MUST be scoped by `_openid`. An update of an existing record SHOULD also include its `_id`.
- Profile updates MUST reject fields outside the action/nickname/avatar and explicitly supported optional profile fields whitelist.
- Gender is one of `male`, `female`, or empty. Birthday uses `YYYY-MM-DD`, empty clears it, and its calendar is `solar` or `lunar`. Solar days are checked against the Gregorian calendar. Lunar days are 1–30 and must not be treated as Gregorian conversion. Region is at most 80 Unicode code points. Recommendations is a boolean.
- A phone number may be bound only through a valid WeChat short-lived authorization code. Neither `updateProfile` nor any alternate client field may write the number or masked value directly. Derive OPENID from the signed-in WeChat context, verify the official response's app identity when present, store the source number only as server-owned account data, and expose its masked representation only.
- Nicknames MUST be trimmed, contain 1 to 24 Unicode code points, and contain no control characters.
- Avatar values MUST be empty or a whitespace-free `cloud://<environment>/<path>` file id of at most 1024 characters. Before persistence, the cloud function MUST verify that CloudBase can resolve the file.
- Missing user records MAY be represented by safe defaults on reads and MUST be created server-side on the first valid update. Duplicate-create races MUST reload and update the owner's record.
- A deactivation request is one logical record per OPENID. The collection MUST have a unique ascending `_openid` index, and repeat or concurrent requests MUST return the same record instead of creating duplicates.
- Local data clearing MUST remove only keys owned by this mini-program feature. It MUST NOT call `wx.clearStorage` because that can erase unrelated data.
- Pages MUST ignore async callbacks after unload and MUST prevent duplicate profile saves or deactivation submissions.

## 4. Validation and Error Matrix

| Condition | Required result |
| --- | --- |
| Missing OPENID | `UNAUTHENTICATED` |
| Unsupported action or malformed argument | `INVALID_ARGUMENT` |
| Unexpected update field | `FORBIDDEN_FIELD` |
| Invalid nickname | `INVALID_ARGUMENT` without a database write |
| Invalid or inaccessible avatar file id | `INVALID_ARGUMENT` without a database write |
| Duplicate deactivation request race | Read and return the existing owner record |
| Unexpected CloudBase/database failure | `INTERNAL_ERROR` with a stable user-safe message |
| Page request finishes after unload | No `setData`, toast, modal, or navigation side effect |

## 5. Good, Base, and Bad Examples

Good: `{ action: 'updateProfile', nickName: '糖糖', avatarUrl: 'cloud://env/avatar/a.png' }` is validated, the avatar is resolved by CloudBase, and the owner-scoped user record is updated.

Base: `{ action: 'updateProfile', nickName: '微信用户', avatarUrl: '' }` updates the editable public fields while server-owned membership and points remain unchanged.

Bad: `{ action: 'updateProfile', _openid: 'another-user', scores: 99999 }` is rejected with `FORBIDDEN_FIELD`; the supplied identity and score are never used.

## 6. Tests Required

- Unit tests for all actions, missing OPENID, defaults, projection, field whitelist, nickname/avatar validation, avatar-access failure, first-write creation, and duplicate races.
- Client-service tests for response validation and stable error mapping.
- Candidate-only contract tests for profile defaults, solar and lunar values, controlled clearing, boolean recommendations, official one-time phone authorization, owner scoping, and masked projection. A source-code candidate does not imply deployment to the active PostgreSQL runtime.
- Page tests for loading/success/error states, duplicate-submit protection, and callbacks after unload.
- Storage tests proving only declared project keys are removed and `wx.clearStorage` is never called.
- Deployment-contract tests proving `wx-server-sdk` is declared and the function is included in deployment documentation.
- Schema/index tests proving `account_deactivation_requests._openid` is unique and ascending.

## 7. Wrong vs Correct

Wrong: query a user by an OPENID sent by the page, merge the whole request into the user document, trust an avatar string without checking it, create a new deactivation row on every tap, or clear all local storage.

Correct: derive OPENID in the cloud function, whitelist and validate editable fields, verify the cloud file before writing, make deactivation owner-unique and idempotent, expose only the public projection, and remove only explicitly owned storage keys.
