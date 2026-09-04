# 个人资料与账号设置技术设计

## Architecture and Boundaries

### Client

- `pages/profile/profile`：资料加载、昵称编辑、微信头像选择、上传及保存。
- `pages/account-settings/account-settings`：隐私说明、授权状态、项目缓存和注销申请。
- `services/account.js`：封装 `accountService` 调用，统一校验 `{ success, data, code, errMsg }`。
- `constants/storage-keys.js`：集中声明项目缓存键和可清理白名单。
- `pages/my/my`：接入新页面，并在 `onShow` 刷新资料摘要。

### Cloud

新增 `cloudfunctions/accountService`，按 action 分派：

- `getProfile`
- `updateProfile`
- `getDeactivation`
- `requestDeactivation`

所有 action 使用云函数上下文中的 OPENID，忽略客户端传入的用户标识。

### Data

- 复用 `users` 集合：`nickName`、`avatarUrl`、`memberStatus`、`scores`、`updatedAt`。
- 新增 `account_deactivation_requests`：
  - `_openid`
  - `status`，初始为 `PENDING`
  - `requestedAt`
  - `updatedAt`
- 为 `_openid` 创建唯一索引 `openid_unique`。

## API Contracts

### getProfile

无业务参数。返回公开投影：

```js
{
  nickName,
  avatarUrl,
  memberStatus,
  scores
}
```

用户记录不存在时返回稳定默认值，不暴露数据库内部字段。

### updateProfile

请求仅接受 `nickName` 与 `avatarUrl`。服务端执行字段白名单更新：

- `nickName`：trim 后 1–24 Unicode 字符，无控制字符。
- `avatarUrl`：允许空值或当前环境可识别的 `cloud://` 文件 ID。
- 拒绝 `scores`、`memberStatus`、`role`、`staffRole`、`_openid` 等越权字段。

返回更新后的公开资料投影。

### getDeactivation

返回当前用户的申请状态；不存在时返回 `null`。

### requestDeactivation

使用唯一索引和重复键兜底实现幂等。首次创建 `PENDING`；已有记录或并发冲突时读取并返回同一状态。

## Frontend Data Flow

1. “我的”页面 `onShow` 请求资料，使用请求序号避免旧请求覆盖新数据。
2. 个人资料页加载资料；选择头像后先上传云存储，再提交资料字段。
3. 保存成功后返回；“我的”页面重新显示时刷新并回显。
4. 账号设置页进入时并行读取微信授权和注销状态，两者失败相互隔离。
5. 清理缓存时遍历共享白名单逐项删除，并报告成功或失败。
6. 注销申请经二次确认后提交，按钮进入 pending 防重复状态，完成后刷新服务端状态。

## Error and State Handling

- 远程页面统一使用 `loading / empty / error / ready` 状态和重试入口。
- 云函数返回稳定业务错误码；客户端日志标注模块和 action，不输出昵称、OPENID 等敏感值。
- 微信 API 不支持、隐私协议未配置、头像上传失败均展示明确提示，不伪装成功。
- 资料摘要加载失败只保留默认展示，不影响页面其他功能。

## Compatibility and Migration

- 保留 `getUserInfo`，积分商城继续使用原接口。
- `orderMode` 的字符串值不变，只将其常量化，因此已有缓存仍可读取。
- 资料缺失字段使用默认头像、默认昵称、普通会员和 0 积分兼容历史用户。

## Rollout and Rollback

部署顺序：

1. 创建 `account_deactivation_requests` 及唯一索引。
2. 安装依赖并部署 `accountService`。
3. 发布客户端服务、页面和“我的”入口。

回滚时先隐藏客户端入口，再回滚客户端和云函数；保留已产生的注销申请记录，避免丢失用户意图。

## Security and Observability

- 身份只取云函数 OPENID。
- 所有写操作严格白名单；服务端重新校验昵称和头像。
- 日志只记录 action、错误码和 trace，不记录完整事件或个人资料。
- 集合及索引同步登记到项目数据库 schema/manifest，防止环境漂移。
