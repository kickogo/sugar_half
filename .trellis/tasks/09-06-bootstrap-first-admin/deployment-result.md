# 首位管理员初始化与运营工作台部署结果

执行时间：2026-09-06 至 2026-09-07  
目标环境：`cloud1-d7gxxh0mz559ebcb3`  
目标 AppID：`wxb837d64ee9008b93`

## 已完成

- 微信开发者工具已登录并连接到目标项目；通过当前登录微信真实调用 `getUserInfo` 取得可信 OPENID。执行记录只保留长度 28 和脱敏摘要，任务文件不记录完整值。
- `roles.openid_unique` 已确认是 `_openid` 唯一索引。写入前目标账号恰有一条旧 `staff` 记录，未发现重复记录。
- 对该唯一记录执行条件更新：`role` 从 `staff` 规范化为 `admin`，新增 `source: manual-bootstrap`、`version: 1` 并更新时间；保留 `_id`、`_openid` 和 `createdAt`。结果为匹配 1、修改 1。
- 写入后复核：线上角色总数仍为 1，目标账号恰有一条 `admin` 记录，来源、版本和时间字段均存在。
- `orderService` 在线状态为 Active/Available；其唯一相关环境变量 `FEATURE_STAFF_ENABLED` 保持字面值 `true`，未改动其他环境变量。
- `catalogAdminService` 已通过微信开发者工具上传真实代码并完成一次运行时元数据兼容修复；在线状态为 Active/Available，代码体积约 11 MB，不再是 286 字节占位函数。
- 新增并复核商品查询索引：
  - `goods.updated_id`: `updatedAt DESC, _id DESC`
  - `goods.status_updated_id`: `status ASC, updatedAt DESC, _id DESC`
- 真实管理员调用 `orderService.staff.capabilities` 成功，返回 `canUseStaffWorkbench: true` 和 `role: admin`。
- 真实管理员调用 `catalogAdminService.list` 成功；商品管理页授权成功并加载 8 条商品；新增商品编辑页授权成功、空表单正常打开。
- 运营工作台页面授权成功并显示“管理员”，可见订单、商品、内容、门店、管理员五个模块；订单列表正常进入空态。

## 未执行与阻塞项

- 当前云存储规则为 `PRIVATE`，含义是“创建者和管理员可读写”，未配置能禁止普通顾客写入 `product-images/` 的自定义规则。因此按任务安全门禁停止图片上传和新增商品写入验收；未创建、上架或删除任何线上商品。
- 没有可用的第二个普通用户真实账号，所以“普通用户入口不可见、页面直达和管理接口被拒绝”仅有本地自动化测试覆盖，未完成真实账号生产验收。
- 当前小程序工作树含用户的其他未提交修改，未上传客户端生产版本，避免把无关改动夹带发布。本次页面验收在微信开发者工具连接的目标环境中完成。

## 部署异常与处置

- CloudBase CLI `fn deploy --dir <函数自身目录>` 曾只更新配置而保留占位代码；随后 `fn code update` 又出现平台 `UpdateFailed`，即使 CLI 返回成功也未采信。
- 最终使用微信开发者工具 CLI、以 `project.config.json` 的 `cloudfunctionRoot` 和函数名上传，随后同时核对在线代码体积、代码内容和真实调用结果，确认真实实现生效。
- 真实调用首次发现微信运行时自动注入 `userInfo` / `tcbContext`，严格字段校验误报 `INVALID_ARGUMENT`。修复仅忽略这两个运行时元数据，授权仍只使用 `cloud.getWXContext().OPENID`；伪造 `openid`、`_openid`、`role`、`isAdmin` 仍被拒绝。

## 回滚

- 管理员角色：按写入前快照把同一记录恢复为 `role: staff`，移除本次新增的 `source` 和 `version`，恢复原 `updatedAt`；必须继续使用 `_id + _openid + 当前版本` 条件更新，禁止无条件覆盖。
- 商品索引：如确认影响线上查询，可分别删除本次新增的 `updated_id` 和 `status_updated_id`；删除索引前先核对管理查询是否仍在使用。
- 云函数：通过微信开发者工具或 CloudBase 历史版本恢复上一版本。注意 `catalogAdminService` 的上一版本是不可用的占位实现，不应作为长期回滚目标。
- `FEATURE_STAFF_ENABLED` 本次未发生变化，无需环境变量回滚。

## 验证摘要

- 本地完整测试：159/159 通过。
- 商品管理定向测试：27/27 通过；`catalogAdminService`：7/7 通过。
- 13 个 SDK 云函数依赖检查通过；相关 JavaScript 语法和 `git diff --check` 通过。
- 上文逐项列出的管理员生产只读调用与页面验收已通过；图片上传、新增商品、普通用户真实账号验收仍按上述原因阻塞。
