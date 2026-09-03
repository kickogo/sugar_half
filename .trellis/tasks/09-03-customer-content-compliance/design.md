# Technical Design

## Boundaries

- 小程序公开页面负责展示、状态切换和用户交互，不直接写数据库。
- 新增 `publicContentService` 云函数，集中处理公共配置、须知、证照的公开读取和管理员维护。
- 新增 `notices`、`licenses` 集合定义及必要索引；继续复用 `public_config` 和现有 `operation_audit`。
- 管理入口放入现有员工工作台，仅管理员可见；具体编辑页面作为独立页面注册。

## Client Pages

### 我的页面

- 将“联系客服”菜单项改为原生 `<button open-type="contact">`，保持现有列表视觉。
- 可在同一区域展示有效客服电话拨号按钮；电话不存在或校验失败时不渲染。
- 下单须知和经营证照继续作为导航菜单项，分别进入新只读页面。
- 删除未兑现权益列表和无效会员开卡交互；首页会员文案改为只描述已经存在的积分能力。

### 下单须知页面

- 状态模型：`loading | ready | empty | error`。
- 展示服务端返回的 `version`、`title`、结构化 `sections` 和 `publishedAt/updatedAt`。
- `sections` 仅接受标题和段落数组，客户端用 `text` 节点渲染。

### 证照公示页面

- 状态模型：`loading | ready | empty | error`。
- 展示已发布记录的主体信息、证照名称、云文件图片和更新时间。
- 图片预览只使用云文件 ID 或经服务端允许的项目资源地址。

### 管理页面

- 管理入口复用现有员工工作台的角色/能力数据，入口仅向管理员展示。
- 页面提供须知草稿保存、发布，以及证照记录新增/编辑、发布/驳回的最小表单。
- 页面不把前端隐藏视为授权；每个写操作都由云函数校验管理员角色。

## Cloud Function Contract

`publicContentService` 使用 `action` 分派：

- `getPublicOverview`：返回可公开客服电话、营业时间等配置。
- `getPublishedNotice`：返回最新已发布须知或 `null`。
- `getPublishedLicenses`：返回已发布证照列表。
- `getAdminContent`：管理员读取草稿和审核状态。
- `saveNoticeDraft` / `saveLicenseDraft`：管理员保存草稿。
- `publishNotice` / `publishLicense` / `rejectLicense`：管理员状态变更并审计。

统一返回 `{ success: true, data }` 或 `{ success: false, code, errMsg }`。公开查询失败不泄露数据库错误；管理错误使用稳定代码，如 `UNAUTHORIZED`、`FORBIDDEN`、`INVALID_PARAM`、`NOT_FOUND`、`INTERNAL_ERROR`。

## Data Model

### notices

- `title: string`
- `version: string`
- `sections: Array<{ title?: string, paragraphs: string[] }>`
- `status: DRAFT | PUBLISHED | ARCHIVED`
- `createdBy/updatedBy/publishedBy: openid`
- `createdAt/updatedAt/publishedAt: server date`

公开查询条件为 `status=PUBLISHED`，按 `publishedAt desc, _id desc` 取一条。

### licenses

- `subjectName: string`
- `licenseName: string`
- `imageFileId: string`
- `status: DRAFT | PENDING | PUBLISHED | REJECTED`
- `reviewRemark?: string`
- `createdBy/updatedBy/reviewedBy: openid`
- `createdAt/updatedAt/reviewedAt/publishedAt: server date`

公开查询条件为 `status=PUBLISHED`，按 `publishedAt desc, _id desc` 返回。

## Authorization and Audit

- 复用项目现有身份和角色判定方式；云函数部署包内必须包含所需共享代码与自己的 `package.json` / `wx-server-sdk` 依赖。
- 管理动作只允许 `ADMIN`，不扩大员工现有权限。
- 成功发布和驳回后写 `operation_audit`；审计失败按项目既有策略处理，但不能把敏感字段写入控制台。

## Compatibility and Rollback

- 新页面和新集合为增量能力，不迁移既有业务数据。
- 未部署云函数或没有已发布内容时，客户端展示明确空/失败状态，不阻断点单和购物车。
- 回滚时可隐藏新入口并回退页面注册；新集合保留不会影响现有业务。
- 不创建演示证照和虚构企业信息。
