# 管理员邀请与权限管理技术设计

## 数据模型

- 沿用 `roles` 唯一 `_openid` 和 `customer|admin`，可新增可选 `displayName`；既有记录无需强制迁移。
- 新增 `admin_invites`：`codeHash`、`codeHint`、`displayName`、`status`、`expiresAt`、`version`、服务端时间，以及相关主体的散列标识。
- `codeHash` 唯一，按 `status + expiresAt` 建索引；状态覆盖 `active`、`redeemed`、`revoked`、`expired`。

## 服务与原子规则

- 新增/扩展 `adminRoleService`：`listAdmins`、`listInvites`、`createInvite`、`revokeInvite`、`redeemInvite`、`revokeAdmin`。
- 除兑换外均需管理员鉴权；兑换仍需微信登录态，并只信任云端上下文 OPENID。
- 邀请码由密码学安全随机源生成、规范化后散列，明文仅创建响应返回一次。
- 列表只返回记录 ID、显示名、是否当前账号和时间等安全字段。
- 兑换在事务内校验散列、状态和有效期，升级目标角色、消耗邀请并审计。
- 邀请撤销使用状态/版本条件，避免与兑换双成功。
- 管理员撤销在事务内重验操作者、目标非本人及管理员数大于 1，再降级目标并审计。

## 客户端与兼容

- 替换管理占位页：管理员列表、邀请列表、创建、复制/分享、撤销邀请、撤销管理员。
- 明文页提示“仅此一次”，离开后不从缓存或日志恢复。
- 撤销管理员二次确认且原因必填；前端隐藏自撤销不替代服务端保护。
- 新增独立兑换页，从分享参数读取邀请码，登录确认后兑换，不暴露其他管理数据。
- 运营页恢复时重验能力，失权后清空数据并返回安全页面。
- 保留首位管理员记录；缺少 `displayName` 时显示安全回退标签。
