# 技术设计：运营工作台实际功能

## Architecture and Boundaries

本任务由两个可独立验收的子任务组成：

- `09-17-store-settings-management`：权威门店配置、管理页面及结算/公开页面消费链路。
- `09-17-admin-management-invitations`：管理员列表、一次性邀请、兑换、撤销及审计。

两个子任务不互相依赖代码；它们共同依赖现有唯一管理员角色合同、受保护页面生命周期合同和审计脱敏规则。父任务在两个子任务完成后负责五模块导航与全量回归。

## Shared Trust Boundary

- 所有管理操作从 `cloud.getWXContext().OPENID` 获取身份，并要求 `roles` 中恰好一条 `role === 'admin'` 的记录。
- 请求若包含 `_openid`、`openid`、`OPENID`、`role`、`isAdmin` 或 `actor` 等身份字段，管理接口失败关闭并记录脱敏安全事件。
- 客户端只表达业务意图；配置版本、邀请状态、角色目标、剩余管理员数量及时间均由服务端重读和判断。
- 页面进入和 `onShow` 重新检查 `staffService.getCapabilities()`；隐藏、卸载或权限失效时递增请求世代并清空受保护数据。

## Store Configuration Design

### Data Model

新增单例集合 `store_configs`，固定文档 ID `primary`。记录包含：

- `name`, `address`, `customerServicePhone`
- `businessHours: { start, end }`
- `coordinates: { latitude, longitude }`
- `pickupEnabled`, `deliveryEnabled`
- `minAdvanceHours`, `maxDistanceMeters`, `deliveryRateCentsPerStartedKm`
- `timezone: 'Asia/Shanghai'`
- `version`, `createdAt`, `updatedAt`, `updatedByHash`

业务配置不含腾讯地图密钥。schema 与 `foundation.indexes.json` 同步声明集合；单例按固定 ID 读取，不需要业务查询索引。

### Service Contract

新增 `storeConfigService`：

- `getPublic`：公开返回顾客需要的门店资料、营业时间和经部署就绪状态裁剪后的自提/配送能力。
- `getAdmin`：管理员读取全部业务配置、版本及不含密钥的就绪诊断。
- `update`：管理员提交完整配置与 `expectedVersion`，服务端严格白名单校验，在事务中创建版本 1 或 CAS 更新并写审计。

无 `primary` 文档时，读取层从现有 `STORE` 常量、营业时段常量和非敏感环境变量构造 `version: 0` 的兼容配置。第一次 `update(expectedVersion: 0)` 创建记录；并发创建只有一个事务成功。

### Checkout Integration

`orderService` 在 `getConfig`、`quote` 与 `create` 路径读取同一权威配置。现有 `generateSlots`、门店快照、配送半径和配送费计算改为接收配置参数，不再从分散常量推导业务值。

- `getConfig` 返回 `configVersion`、门店 DTO、动态时段、能力及现有兼容 `rules` 字段。
- `quote` 返回权威配送费、距离和 `configVersion`。
- `create` 接收报价对应的 `configVersion`；事务前重读配置，不一致则返回稳定的 `STORE_CONFIG_CHANGED`，不创建订单。
- 订单继续保存门店、营业/履约和配送费快照，后续配置修改不回写历史订单。
- 配送能力同时要求业务开关、合法坐标和部署环境中的地图密钥就绪；任何一项缺失都失败关闭。

`publicContentService.getPublicOverview` 与顾客端门店展示读取 `store_configs`，无记录时保留当前 `public_config`/常量兼容回退。完成迁移后，业务写入只走 `storeConfigService`。

## Administrator Management Design

### Data Model

扩展 `roles` 兼容字段：管理员记录可包含 `displayName`，既有首位管理员缺失时显示“当前管理员”或稳定脱敏标识，不要求生产迁移。

新增 `admin_invites`：

- `codeHash`（唯一）、`codeHint`、`displayName`
- `status: ACTIVE | REDEEMED | REVOKED | EXPIRED`
- `expiresAt`, `version`, `createdAt`, `updatedAt`
- `createdByHash`, `redeemedByHash`, `redeemedAt`, `revokedByHash`, `revokedAt`

数据库只保存邀请码摘要与非敏感提示。邀请码使用密码学安全随机源生成可人工输入的高熵字符串，明文仅在创建响应中返回一次。schema 和索引清单同步声明 `code_hash_unique` 以及管理员列表所需的状态/时间索引。

### Service Contract

新增 `adminRoleService`：

- `list`：管理员返回管理员 DTO 与邀请 DTO；DTO 不含 OPENID、邀请码摘要或原始审计身份。
- `createInvite`：管理员提供受限长度的备注名称，创建 24 小时有效邀请并一次性返回明文。
- `revokeInvite`：管理员按邀请 ID 与版本撤销 `ACTIVE` 邀请。
- `redeemInvite`：任何已认证用户可提交邀请码并确认兑换；服务端按摘要查询并在事务中校验状态、到期时间和角色唯一性，将缺失/`customer` 角色创建或更新为 `admin`，同时把邀请标为 `REDEEMED`。
- `revokeAdmin`：管理员提交目标角色 ID、目标版本和撤销原因；事务重读操作者与目标，禁止自撤销，统计当前管理员并禁止撤销最后一人，然后把目标更新为 `customer` 并写审计。

并发兑换、邀请撤销与角色撤销依靠唯一索引、状态版本和事务冲突收敛。角色记录不删除，以保留唯一身份与版本历史。

### Client Flow

`admin-management` 替换占位页，提供管理员列表、邀请列表、生成/复制/分享/撤销邀请及撤销管理员。危险操作使用摘要确认；撤销管理员额外要求原因。

新增受限的邀请兑换页。该页不出现在普通用户菜单中，只通过管理员分享卡片或带码路径进入；兑换前不调用管理员列表接口，成功后刷新能力并引导进入运营工作台。分享链接泄露的风险由高熵、24 小时、一次性及可撤销约束控制。

## Compatibility and Migration

- 保留 `staff.*` action、`FEATURE_STAFF_ENABLED` 及现有五模块路由，避免破坏既有客户端。
- 旧客户端可继续读取 `orderService.getConfig` 的现有字段；新增字段向后兼容。
- 既有首位管理员记录无 `displayName` 仍可授权和展示，不做自动提权迁移。
- 无门店配置文档时继续当前行为；生产创建集合、索引与初始配置属于后续明确授权的部署步骤，不由本地测试代替。

## Failure, Rollback, and Operations

- 新页面可通过恢复占位路由回滚；服务端集合保留，不删除数据。
- `store_configs` 读取失败时管理页显示可重试错误，结算不得静默使用过期缓存；仅“文档不存在”允许兼容回退。
- 配置写入后发现问题时，由管理员基于最新版本保存上一版业务值；审计保留，不直接数据库回滚。
- 管理员邀请功能异常时停止创建新邀请；现有 `roles` 授权不依赖邀请服务，已存在管理员仍可使用工作台。
- 生产部署需要单独核对环境、集合、索引、云函数状态与真实管理员/普通用户验收；本任务的本地实现不自动执行生产写入。

## Key Trade-offs

- 单例配置比多门店模型简单，符合当前单门店范围；未来多门店需显式迁移，而不是提前引入复杂度。
- 保存即生效减少运营步骤；变更摘要、CAS 与审计承担误操作和并发风险控制。
- 邀请码兑换需要目标本人参与，但避免管理员处理或泄露完整 OPENID。
- 所有管理员权限相同，因此不引入“只有超级管理员才能管理管理员”的隐藏第三角色；安全由不可自撤销、不可撤销最后管理员和审计保障。
