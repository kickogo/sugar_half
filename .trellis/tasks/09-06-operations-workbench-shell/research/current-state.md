# 现状调查（2026-09-06）

## 已有能力

- `miniprogram/pages/my` 通过 `staff.capabilities` 控制“员工履约工作台”入口。
- `miniprogram/pages/staff-workbench` 已包含订单履约、退款列表/审核、分页、详情抽屉、生命周期失效和撤权退出。
- `miniprogram/pages/public-content-admin` 已存在，且对应云函数按唯一 `admin` 角色授权。
- 工作台物理路由已在 `miniprogram/app.json` 注册，且不属于 tabBar。

## 当前角色分歧

- `cloudfunctions/orderService/staff/core.js` 当前允许 `staff` 与 `admin`。
- `orderService` 的工作台 capability、履约及退款管理沿用同一 staff guard。
- `benefitService` 仍允许 `staff`、`admin` 或 legacy `isAdmin` 操作核销，需要在两角色合同下同步检查。
- `config/user.interface.ts` 和 `config/基础合同与兼容矩阵.md` 声明 customer/staff/admin 三种角色。
- 公示内容服务已是 admin-only，因此新的统一合同应向这一更严格边界对齐。

## 主要测试影响面

- `cloudfunctions/orderService/test/staff.test.js`
- `cloudfunctions/orderService/test/refund.test.js`
- `test/staff-service.test.js`
- `test/staff-workbench-page.test.js`
- `test/public-content-pages.test.js`
- `test/foundation-migration.test.js`
- 与 `benefitService` 管理角色相关的测试

## 规划结论

- 这是跨前端、云函数、配置合同和测试的复杂任务，需要 PRD、设计与实施文档。
- 本轮保留内部 staff 命名，避免同时做无业务价值的大规模路由/API 重命名。
- legacy staff 自动升级会扩大未来商品、门店和管理员管理权限，应默认失败关闭并人工审核迁移。
