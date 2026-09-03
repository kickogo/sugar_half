# Implementation Plan

## 1. Remove unfulfilled membership claims

- 调整首页和“我的”页面会员区域，删除尚未兑现的权益及无效领卡事件。
- 保留真实积分入口或中性说明，确认页面布局在删除模块后无空洞。

## 2. Implement public content backend

- 新增 `publicContentService` 云函数及独立依赖声明。
- 实现公开读取、管理员草稿维护、发布/驳回、参数校验、角色校验和审计。
- 为 `notices`、`licenses` 增加 schema/interface 与复合索引清单，校验 `public_config` 的读取约定。

## 3. Implement customer service and public pages

- 将“联系客服”替换为微信官方客服按钮，并添加可选电话读取和拨号能力。
- 新增下单须知页面，完成四态展示、结构化内容渲染和重试。
- 新增经营证照公示页面，完成四态展示、图片预览和重试。
- 在 `app.json` 注册页面并修正菜单导航。

## 4. Implement admin maintenance

- 在现有员工工作台为管理员增加合规内容管理入口。
- 新增最小管理页面，支持须知草稿/发布和证照草稿/发布/驳回。
- 验证员工与普通用户无法通过直接调用绕过权限。

## 5. Targeted validation

- 对新增和修改的 JavaScript 运行 `node --check`。
- 用 PowerShell `ConvertFrom-Json` 检查新增/修改 JSON 文件。
- 运行与 `publicContentService`、页面状态和权限相关的针对性测试（若项目已有对应测试框架）。
- 检查 `app.json` 页面注册、云函数 `package.json`、schema/interface 和索引清单一致性。
- 手工审阅 WXML：客服按钮必须为 `open-type="contact"`；公开内容不得出现客户端写数据库代码或 HTML 渲染。

## Risk and Rollback Points

- 云函数写权限与审核状态是最高风险点；检查失败时优先回滚管理入口，不影响公开页面降级。
- 微信客服人员绑定属于外部配置，代码验收以原生客服按钮存在且不被 JavaScript 拦截为准。
- 真实证照缺失时必须保留空状态，禁止以演示数据填充。
- 本批不运行无关的完整测试套件；最终跨层检查仅覆盖受影响模块。
