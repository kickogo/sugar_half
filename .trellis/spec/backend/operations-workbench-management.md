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

## 会员营销操作

- 候选入口 `backend/club/benefitService/ops.js` 统一检查 `ops.*` 权限。管理读写需要同时启用工作台及会员服务，并在事务中核对唯一管理员角色。暂停与恢复会员、发卡、作废卡只允许超级管理员。
- 商家写操作在同一事务保存请求摘要、脱敏审计和业务结果。相同请求号与不同内容冲突。礼品卡仅首发返回卡密，列表、重放和审计不得含密钥、卡号、密码或其派生数据库主键。调分必须调用积分批次逻辑。顾客兑换后旧库存表单失效，券参数的调整只影响未来领取。
- 保留顾客预览白名单。商家演示用 `npm run preview:merchant` 单独构建，禁止引入真实管理接口、密钥和线上配置。回归覆盖 `test/ops-*.test.js` 和 `test/club-benefit-api.test.js`。

## 经营数据只读查询

`ops.insights` 只接受 days 为 1、7、30。服务器统一按北京时间确定区间，在范围查询前后复核管理员权限。通过独立只读请求分页获取，按时间加编号推进，读取中断、断页或超限均不能把部分结果当作完整数据返回。营业额与退款归属见[经营看板说明](../../../backend/club/README.md)。顾客端不加载统计模块，独立演示只复用无依赖的计算函数并标明模拟。回归覆盖 `test/insights-*.test.js`、权益服务及预览联动测试。


## 商家工作台预览与生产边界

- 顾客预览不打包运营页面、商品管理模拟器或电脑工具。离线构建维持禁止网络请求的策略。商家独立文件通过同一份商品目录联动，顾客首页、点单页和「我的」只读取已发布装修。
- 共享演示只在专用构建中允许同源请求，由本地进程管理模拟会话。默认仅监听回环，局域网需显式开启。该演示使用同一虚构身份，不复用正式管理员权限，也不得接入云环境或真实账号。
- 商品写入按商品版本和共享快照版本校验，批量操作整批提交。手机和电脑新增均为下架，恢复后同样保持下架。模拟权限和练习订单不作为上线验收依据。

## 多页面门店装修

- `miniprogram/utils/decoration.js` 负责默认配置、旧版补齐和站内跳转。分类使用 `miniprogram/constants/catalog-categories.js` 的标识。分类横幅以空图片表示跟随该分类首件商品，显示开关单独保存。品牌资讯卡片与首页区块使用同一个可见状态。
- `miniprogram/services/decoration-admin.js` 负责草稿、发布和历史版本。先比对装修版本再整体更新。发布时把原发布版加入历史并保留最近五版。载入历史不自动发布。手机工作台进入及提交都复核管理员权限，选图返回时保留表单，失活页面丢弃过期回调。
- 商家浏览器预览通过同一份本机数据或局域网演示同步装修。共享演示服务端复核快照版本、图片来源、展示位结构与站内跳转。原生端目前使用本机存储，不代表正式云端发布。顾客独立预览不得包含装修管理页或写入服务。
- 回归覆盖 `test/mobile-decoration.test.js`、`test/decor-customer.test.js`、`test/desktop-decor.test.js`、`test/desktop-server.test.js`、`test/desktop-preview.test.js`。
