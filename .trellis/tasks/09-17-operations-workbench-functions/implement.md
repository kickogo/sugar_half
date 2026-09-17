# 执行计划：运营工作台实际功能

## Work Order

1. 启动并完成子任务 `09-17-store-settings-management`。
   - 新增门店配置 schema、索引清单和纯校验/投影模块。
   - 实现 `storeConfigService` 管理/公开接口及审计。
   - 将 `orderService` 的门店快照、时段、能力、报价与下单改为读取版本化配置。
   - 将公开门店信息和顾客端展示接入同一来源。
   - 将门店设置占位页替换为受保护表单、变更摘要和 CAS 保存交互。
2. 启动并完成子任务 `09-17-admin-management-invitations`。
   - 新增邀请码 schema、索引和密码学安全生成/摘要模块。
   - 实现管理员列表、邀请创建/撤销/兑换和管理员撤销事务。
   - 扩展角色 DTO/备注的兼容读取，不迁移既有管理员。
   - 将管理员管理占位页替换为真实列表与操作，并新增不在菜单展示的兑换页。
3. 父任务集成。
   - 核对工作台五模块路由、能力刷新和权限撤销后的页面清理。
   - 运行订单、商品、内容、账号及新增模块回归。
   - 更新相关 Trellis 规范，记录新增的服务端合同和发布门禁。

两个子任务代码上可独立实施；父任务完成依赖两个子任务均通过各自验收。若并行实施，双方不得共同重写管理员鉴权工具，优先复用现有共享身份/审计模块并协调 schema 清单改动。

## Validation Plan

- `node --check`：所有新增/修改的业务 JavaScript、云函数与页面脚本。
- JSON 解析：`app.json`、云函数 `package.json`、新增 schema 与 `foundation.indexes.json`。
- 针对性测试：门店配置校验/CAS/兼容回退、动态时段/报价/配置版本、邀请生命周期/并发兑换、自撤销/最后管理员/撤销原因、DTO 脱敏与页面生命周期。
- 回归测试：`npm test`，并单独关注订单履约、商品管理、公开内容、运营角色与页面契约测试。
- Trellis 质量检查：任务上下文校验、规格符合性、跨层数据流、重复代码与工作区差异审查。
- 微信开发者工具：管理员与普通用户各一条路径，验证入口可见性、直达拒绝、配置保存、邀请兑换、权限撤销和页面状态清理。
- CloudBase 发布前检查：目标环境、集合/索引、云函数依赖与环境变量；实际部署和生产写入必须获得单独授权。

## Risky Files and Rollback Points

- `cloudfunctions/orderService/core.js` 与 `index.js`：影响结算、报价、时段和历史订单快照；先保留兼容默认值，并用既有订单测试锁定行为。
- `cloudfunctions/publicContentService/service.js`：影响“我的”页公开电话与营业时间；只有文档不存在时兼容回退，数据库故障不伪装为空配置。
- `config/foundation.indexes.json` 与新增 schema：必须双向一致；不在测试中连接生产环境。
- `roles` 写入事务：任何失败不得留下已兑换邀请但未提权，或已降权但未审计的部分状态。
- `miniprogram/app.json` 与受保护页面：新增兑换路由时避免向普通用户暴露管理入口。

## Pre-start Gate

- `prd.md`、`design.md`、`implement.md` 已完成且无阻塞问题。
- 父任务及两个子任务的 `implement.jsonl`、`check.jsonl` 均包含真实规范上下文，不保留 `_example`。
- 用户已审阅最终规划摘要，并在后续消息中明确批准开始实施。
- 开始前重新读取 `.trellis/spec/` 对应规范并确认现有脏工作区，避免覆盖无关改动。
