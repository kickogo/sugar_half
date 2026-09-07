# 首位管理员部署前置审计

审计时间：2026-09-06 22:01 +08:00；本地复核：2026-09-07  
审计范围：仅本地仓库、只读检查和测试；未连接或修改生产 CloudBase，未操作微信开发者工具，未上传云函数或小程序。

## 执行前结论（历史快照）

状态（审计当时）：**生产写入尚未就绪，需先完成线上只读门禁核对。** 后续实际执行结果以同目录 `deployment-result.md` 为准；该文件记录管理员初始化和管理端只读验收已完成，图片上传、新增商品及普通用户真实账号验收仍被阻塞。

本地实现和测试基线已通过。`orderService` 目标目录与提交 `886b18ea903755f3b6b055104e627138d564587d` 一致；`catalogAdminService/index.js` 另含本任务复核期间加入的窄范围运行时元数据兼容修复，尚未进入该提交，制作部署快照时必须显式包含并复核这项差异。当前工作树还含与本次部署无关的未提交改动，不能直接把整个当前小程序目录上传。仓库中没有可供核对或发布的 CloudBase 存储规则文件，因此在控制台证明普通用户不能写入 `product-images/` 前，商品图片上传和新增商品验收必须停止。

## 仓库证据

- `project.config.json` 声明 AppID `wxb837d64ee9008b93`，`miniprogramRoot` 为 `miniprogram/`，`cloudfunctionRoot` 为 `cloudfunctions/`。
- `miniprogram/app.js` 的目标环境为 `cloud1-d7gxxh0mz559ebcb3`；`orderService` 与 `catalogAdminService` 均通过 `cloud.DYNAMIC_CURRENT_ENV` 使用部署时当前环境。仓库配置不能替代开发者工具和 CloudBase 控制台的在线环境确认。
- `config/roles.schema.json` 约束角色为 `customer | admin`；`config/foundation.indexes.json` 声明 `roles.openid_unique`，字段为 `_openid asc`，且 `unique: true`。
- 两个服务端入口都从 `cloud.getWXContext().OPENID` 取身份，并按 `_openid` 最多读取两条角色记录；只有恰好一条 `role === 'admin'` 时授权。
- `orderService` 仅在 `FEATURE_STAFF_ENABLED === 'true'` 时开放运营能力。值必须是小写字面量字符串 `true`。
- `catalogAdminService` 新增商品固定写入 `status: 0`、`version: 1`；图片只接受当前环境 `product-images/` 下的 JPG、PNG 或 WebP 云文件 ID，主图一张、详情图最多两张。
- 商品管理列表还依赖 `goods.updated_id`（`updatedAt desc, _id desc`）和 `goods.status_updated_id`（`status asc, updatedAt desc, _id desc`）。部署验收前必须确认这两个索引已在线生效。
- `getUserInfo` 使用云端上下文 OPENID 查询用户并返回 `_openid`，可由当前登录微信账号实际调用以取得可信身份。原始响应不得进入截图、聊天、终端记录或任务文件。
- `orderService` 和 `catalogAdminService` 未包含本地 `node_modules`，各自 `package.json` 声明 `wx-server-sdk ~2.6.3`，部署时必须选择云端安装依赖并上传完整函数目录。

## 工作树隔离

当前 HEAD：`886b18ea903755f3b6b055104e627138d564587d`。

以下部署目标相对 HEAD 无差异：

- `cloudfunctions/orderService/`
- `miniprogram/pages/staff-workbench/`
- `miniprogram/pages/product-management/`
- `miniprogram/pages/product-edit/`
- `miniprogram/services/catalog-admin.js`
- `miniprogram/app.json`
- `miniprogram/app.js`

`cloudfunctions/catalogAdminService/index.js` 相对 HEAD 有一项本任务范围内差异：仅忽略微信运行时注入的顶层 `userInfo` 与 `tcbContext`，授权身份仍只取 `cloud.getWXContext().OPENID`，两项元数据不会持久化，其他未知字段仍拒绝。

但当前工作树至少存在 `miniprogram/pages/my/my.wxml`、`miniprogram/pages/my/my.wxss` 和 `project.private.config.json` 的未提交改动，另有其他无关修改和未跟踪任务文件。因此：

- 两个云函数只能在逐项复核任务范围差异后，从独立发布快照上传完整函数目录；该快照必须包含上述 `catalogAdminService` 兼容修复，且不得夹带其他工作树修改。
- 小程序客户端不得从当前工作树直接上传；应从上述 HEAD 创建独立、干净的发布快照并显式纳入本任务所需差异后，在开发者工具中重新确认 AppID 和环境再上传。
- 不得用清理、回滚或覆盖当前工作树来制作发布包。

## 生产执行顺序

以下步骤均未在本次审计中执行。

1. 在微信开发者工具和 CloudBase 控制台双重确认 AppID 为 `wxb837d64ee9008b93`、环境为 `cloud1-d7gxxh0mz559ebcb3`；任一不一致立即停止。
2. 只读记录 `orderService` 当前版本、全部环境变量的字段名以及 `FEATURE_STAFF_ENABLED` 原值。不得输出变量值或密钥；后续只修改该一个开关。
3. 只读核对 `roles` 集合：按完整 `_openid` 分组检查全表重复；任何重复、未知角色或结构异常都停止并交由用户审核，不自动删除或合并。
4. 核对或创建唯一索引 `roles.openid_unique`：`_openid asc`、唯一。索引未生效前不得写管理员记录。
5. 由电脑上当前登录的目标微信账号运行目标小程序并实际调用 `getUserInfo`。原始 OPENID 只保留在本机操作上下文中，对外只报告“取得/未取得、长度、首尾各两位的脱敏摘要”。
6. 用可信 OPENID 精确查询 `roles`：
   - 零条：新增 `{ _openid, role: 'admin', source: 'manual-bootstrap', version: 1, createdAt: <同一毫秒时间戳>, updatedAt: <同一毫秒时间戳> }`，`_id` 由数据库生成。
   - 一条 `customer`：保留 `_id`、`_openid`、`createdAt`，把角色改为 `admin`、来源改为 `manual-bootstrap`，将有效正整数版本加一并更新 `updatedAt`。
   - 一条结构有效的 `admin`：幂等完成，不重复写入。
   - 多条、未知角色、版本或时间字段异常：停止，不自动修复。
7. 写入后重新查询，确认该 OPENID 恰好一条 `admin`；抽查其他角色记录数量和内容未变化。记录脱敏前后结构及回滚所需的原角色、版本和时间，不记录完整 OPENID。
8. 在目标环境依次右键部署完整 `cloudfunctions/orderService/` 和 `cloudfunctions/catalogAdminService/`，选择“上传并部署：云端安装依赖”。记录部署前后函数版本；不要只上传 `index.js`。
9. 保留 `orderService` 的其他环境变量，只将 `FEATURE_STAFF_ENABLED` 设为字面量 `true`。不得顺带启用支付、退款或其他开关。
10. 核对 `goods.updated_id`、`goods.status_updated_id` 已生效，并读取实际存储规则。只有实际规则证明普通用户不能写 `product-images/`、管理员上传链路可用时，才继续图片验收。
11. 从干净的 HEAD 发布快照编译、预览并上传小程序；不得夹带当前工作树修改。
12. 管理员重新进入“我的”页面，验证入口、工作台、商品列表和新增商品默认下架。再用真实非管理员账号验证入口不可见、页面直达及管理接口均拒绝。没有第二账号时必须把该项记为未验证。

## 阻断项与回滚点

- **在线身份未核对**：仓库只能给出声明值，尚未确认开发者工具当前项目、AppID、登录账号和控制台环境。
- **角色与索引未核对**：尚未查询线上 `roles` 数据，也未确认 `openid_unique` 已生效。
- **功能开关未核对**：尚未读取 `orderService.FEATURE_STAFF_ENABLED` 原值及线上函数版本。
- **存储规则缺少仓库证据**：未找到 CloudBase 存储规则文件；在控制台完成只读验证前，禁止商品图片上传和新增商品验收。
- **商品管理索引未核对**：`goods.updated_id` 和 `goods.status_updated_id` 的线上状态未知。
- **客户端发布源不干净**：当前工作树含未提交改动，必须使用独立干净快照。
- **真实双账号验收未完成**：管理员和普通用户的实际授权结果尚未验证。

回滚顺序：验收失败先把 `FEATURE_STAFF_ENABLED` 恢复为原值；云函数回退到部署前记录的版本；新增管理员记录按记录的文档 ID 删除，已有角色更新则恢复写入前角色、来源、版本和时间字段。索引和兼容性数据字段保留，不做破坏性回滚。测试商品只能保持下架，删除或上架均需另行确认。

## 已完成的本地检查

```text
npm test
PASS — 159/159

node --test test/catalog-admin-service.test.js
PASS — 7/7

npm run check:cloudfunctions
PASS — cloudfunction dependency check passed (13 SDK functions)

node --check cloudfunctions/orderService/index.js
PASS

node --check cloudfunctions/catalogAdminService/index.js
PASS

node --check cloudfunctions/getUserInfo/index.js
PASS

node --test cloudfunctions/orderService/test/staff.test.js
PASS — 10/10

python ./.trellis/scripts/task.py validate .trellis/tasks/09-06-bootstrap-first-admin
PASS — implement/check context each contains 3 entries
```

这些结果只证明本地代码和任务结构，不证明云端环境、索引、规则、函数版本、环境变量或真实账号权限已经部署成功。
