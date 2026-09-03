# Production rollout result

Environment: `cloud1-d7gxxh0mz559ebcb3`

Completed on 2026-09-03:

- Created empty collections: `notices`, `licenses`, `public_config`.
- Verified `notices` indexes: `status_published_id`, `status_updated_id`.
- Verified `licenses` indexes: `status_published_id`, `updated_id`.
- Verified `public_config` index: `published_version`.
- Verified existing `audit_events` index: `resource_created_id`.
- Confirmed all three managed-content collections contain zero records; no placeholder business content was published.
- Deployed `publicContentService` as an active Node.js 16.13 function with cloud-installed `wx-server-sdk`.
- Smoke-tested `getPublicOverview`, `getPublishedNotice`, and `getPublishedLicenses` against the production environment.
- Confirmed an invocation without WeChat identity cannot call `getAdminContent` and receives `UNAUTHORIZED`.
- Ran the two public-content test files: 10 tests passed.
- Ran JavaScript syntax checks and the cloud-function dependency check successfully.

Expected empty-state responses until an administrator publishes real content:

- Public overview: empty customer-service phone and business hours.
- Order notice: `notice: null`.
- Business licenses: `licenses: []`.

The administrator can later add and publish real content through the capability-gated public-content management page. No application code change or redeployment is required for content updates.
