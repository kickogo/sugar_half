# 技术设计：初始化首位管理员并部署运营工作台

## 边界与信任模型

本任务是一次受控生产运维，不新增自助提权接口。管理员身份必须来自目标微信账号在目标小程序环境中调用云函数时产生的 `cloud.getWXContext().OPENID`。完整 OPENID 仅在本机运行时与 CloudBase 控制台之间流转，不写入任务文档、提交或聊天。

授权记录位于 `roles` 集合。服务端已有的 `catalogAdminService`、`orderService`、退款、公示内容和积分能力都按 `_openid` 查询最多两条记录，并只在恰好一条记录的 `role` 为 `admin` 时授权。`roles._openid` 的 `openid_unique` 唯一索引是数据库侧防重复边界，代码侧仍保持重复即拒绝。

## 执行数据流

1. 读取微信开发者工具当前项目与 CloudBase 环境，必须匹配仓库 AppID 和 `cloud1-d7gxxh0mz559ebcb3`。
2. 当前登录微信账号运行小程序，通过现有 `getUserInfo` 云函数取得可信 OPENID；只在自动化进程内保存，展示时脱敏。
3. 在 CloudBase 中只读查询 `roles`：
   - 零条：在唯一索引有效后创建首位管理员记录。
   - 一条 `customer`：保留记录 ID 和创建信息，更新为 `admin` 并递增版本。
   - 一条 `admin`：视为幂等完成，只核对字段和索引。
   - 多条、未知角色或结构异常：停止，不自动修复。
4. 部署 `orderService` 与 `catalogAdminService` 当前代码/依赖，将 `orderService.FEATURE_STAFF_ENABLED` 设为字面值 `true`，不修改其他生产开关。
5. 编译或预览当前小程序，重新进入“我的”页触发能力检查，再验证工作台和商品管理。

## 角色记录合同

首位管理员记录满足 `config/roles.schema.json`：`_openid`、`role: 'admin'`、`source: 'manual-bootstrap'`、正整数 `version`、数字毫秒时间戳 `createdAt/updatedAt`。新增时由 CloudBase 生成 `_id`；更新已有记录时保留 `_id` 和 `createdAt`。

## 部署与兼容

- `orderService` 保留内部 `staff.*` action 和环境变量名称，仅产品角色为管理员。
- 小程序仍是同一个用户版小程序，通过能力结果动态显示运营入口。
- 云函数部署使用动态当前环境，部署前必须再次确认环境，避免把本地目标误发布到其他 CloudBase 环境。
- 商品图片仅允许当前环境的 `product-images/`；存储规则未能确认顾客禁止写入时，不进行图片上传验收。

## 失败与回滚

- 环境或 AppID 不一致：写入前停止。
- 唯一索引创建失败：保持角色数据不变，报告冲突。
- 角色写入后部署失败：将新建记录删除，或把既有记录恢复到写入前快照；完整 OPENID 不进入回滚记录。
- 部署后验收失败：先将 `FEATURE_STAFF_ENABLED` 恢复为原值以隐藏入口，再诊断云函数；不通过客户端绕过权限。
- 验收商品只保存为下架；未经用户另行批准不执行上架。若为了验收创建了数据，记录其文档 ID 并在用户批准后删除或保留。

## 安全操作确认

创建/修改管理员记录和发布环境变量都是生产权限变更。执行时遵循工具的交互确认要求；在最终确认界面再次展示目标环境、动作类别和脱敏账号标识，不展示密钥或完整 OPENID。
