# Tosweet 小程序项目导航

微信开发者工具导入仓库根目录，公共设置使用 [project.config.json](../project.config.json)。`project.private.config.json` 仅供本机使用，可覆盖公共设置。切换到仍跟踪此文件的旧分支前，请先备份个人设置。

| 用途 | 位置 |
| --- | --- |
| 小程序页面与接口 | [页面注册](../miniprogram/app.json) · [云环境与函数名](../miniprogram/services/cloud.js) |
| 开发约定 | [命名与数据校验](../.trellis/spec/frontend/type-safety.md) · [目录结构](../.trellis/spec/frontend/directory-structure.md) |
| 设计参考 | [新版顾客页面与录屏对照](./design/顾客页面验收.md) · [原五张设计稿与原图](./design/readme.md) · [闲置图片](./archive/design/) |
| 离线预览 | [顾客页面预览与模拟数据](../preview/README.md) · 在根目录运行 `npm run preview` |
| 本地工具 | [数据迁移说明](../scripts/migrations/README.md) · [自动化测试](../test/) |
| PostgreSQL 后端 | [适配层源码及离线构建](../backend/postgres/README.md) · [云函数、业务表及索引对照](./后端映射.md) |
| 旧版文档数据库 | [集合说明](../config/数据库结构说明.md) · [空数据模板](./archive/seeds/) · [旧云函数部署说明](./archive/云函数部署说明.md) |

## 验证

在仓库根目录使用 Node.js 22 运行 `npm run test:all` 和 `npm run check:cloudfunctions`。微信端待验事项见 [v2 验收记录](../.trellis/tasks/archive/2026-12/12-28-miniapp-v2/implement.md)。

客户端目标环境使用 PostgreSQL。仓库的旧版云函数、建库与部署资料仅供旧系统维护和接口比对，请勿直接套用到新环境。
