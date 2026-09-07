# 执行计划：初始化首位管理员并部署运营工作台

## 1. 部署前只读核对

- 检查工作区和提交，确认部署来源包含运营工作台与商品管理提交，排除未提交的无关改动。
- 打开微信开发者工具，确认项目 AppID、云环境及当前登录微信账号。
- 核对目标环境现有 `roles` 集合、角色记录、唯一索引、`orderService` 环境变量、云函数版本和存储规则。
- 记录原始环境变量值和目标角色记录脱敏快照，作为回滚依据。

## 2. 获取可信管理员身份

- 运行目标小程序并调用 `getUserInfo`，在本机进程中取得当前微信账号的可信 OPENID。
- 只输出取得状态、长度及脱敏摘要；任何诊断截图或日志不得包含完整值。
- 用该 OPENID 查询 `roles`，按零条/一条/异常分支处理；异常分支停止。

## 3. 准备权限基础资源

- 若 `roles` 不存在则创建集合；按 `config/roles.schema.json` 和 `config/foundation.indexes.json` 建立 `_openid` 唯一索引 `openid_unique`。
- 在唯一索引有效后，新建或幂等更新目标账号的唯一 `admin` 记录。
- 重新查询并确认恰好一条 `admin`，同时确认其他角色记录未变化。

## 4. 部署运营能力

- 从已提交代码部署 `orderService` 和 `catalogAdminService`，安装云端依赖；不将本地 `node_modules` 上传。
- 保留 `orderService` 其他环境变量，只把 `FEATURE_STAFF_ENABLED` 设为 `true`。
- 核对 `product-images/` 存储规则；仅在顾客禁止写、管理员上传链路可用时继续图片验收。
- 编译/预览小程序当前代码，不夹带工作区中无关的未提交文件。

## 5. 验收

- 管理员重新打开“我的”页，确认出现运营工作台入口并可进入商品管理。
- 调用商品管理读取接口，确认服务端管理员授权成功。
- 新建一条明确标记的验收商品，验证默认下架、1 张主图和可选详情图；不执行上架。
- 使用非管理员身份验证入口不可见和直达/接口拒绝；如当前没有第二个测试账号，明确记录该项未验证，不能用客户端模拟角色代替。
- 检查日志与任务记录没有完整 OPENID、密钥或原始敏感响应。

## 6. 结果与回滚

- 将部署版本、索引状态、环境变量状态、脱敏管理员标识、验收结果和未完成项写入任务结果。
- 任一步骤失败时按 `design.md` 恢复环境变量和角色记录；不自动删除线上冲突数据。
- 运行任务校验与相关本地测试，提交仅包含本任务 Trellis 记录；生产操作结果单独说明。

## Validation

```powershell
npm test
npm run check:cloudfunctions
node --check cloudfunctions/orderService/index.js
node --check cloudfunctions/catalogAdminService/index.js
python ./.trellis/scripts/task.py validate .trellis/tasks/09-06-bootstrap-first-admin
```

人工/真实环境门禁：项目与环境一致、唯一索引有效、唯一管理员授权、工作台入口、商品管理读取、默认下架、普通用户拒绝、存储写权限。

## Risky Operations and Rollback Points

- `roles` 写入前保存脱敏结构快照；新建可删除，更新可恢复原角色和版本。
- `FEATURE_STAFF_ENABLED` 修改前记录原值；验收失败优先恢复原值。
- 云函数部署前记录线上版本；回滚使用控制台历史版本或重新部署上一提交。
- 测试商品禁止上架；是否删除属于单独的线上数据操作。
