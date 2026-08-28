# 首页精简实施清单

1. [x] 重写 `miniprogram/pages/index/index.wxml`，仅保留主视觉、双入口、会员卡片和辅助入口。
2. [x] 精简 `miniprogram/pages/index/index.js`，删除商品推荐/门店详情等首页专用请求，保留导航、购物车提示和安全错误处理。
3. [x] 重写 `miniprogram/pages/index/index.wxss`，建立参考图风格的单列层级、双入口卡片、品牌色占位和 safe-area 布局。
4. [ ] 校验入口跳转、图片失败占位、窄屏/大字号布局及底部 TabBar 不遮挡。
5. [x] 更新相关前端规范或设计契约，记录首页模块边界。
6. [x] 移除点单页促销行和冗余单字徽标，修正规格弹窗双操作及响应式布局。
7. [x] 统一 `syncCart.cartItemId` 契约并补旧成功响应的只读兼容路径。
8. [x] 修复购物车刷新/错误态/临时图片与积分商城独立加载、字段映射和中文状态。
9. [x] 补充部署说明、跨层规范和自动化回归测试。
10. [x] 对齐已兑权益稳定分页索引，并补云函数依赖闭包与索引契约测试。

## 验证命令

- `node --check miniprogram/pages/index/index.js`
- `npm test`
- `git diff --check`
- 微信开发者工具：首页首屏、两种点单入口、图片失败、窄屏、大字号、弱网。

## 风险与回滚点

- 风险文件：`miniprogram/pages/index/index.{wxml,wxss,js}`。
- 回滚点：恢复这三个文件即可；不涉及云函数和持久化数据。

## 实施记录

- 已完成首页 WXML、JS、WXSS 精简实现。
- 已完成主视觉失败占位、双点单入口、会员卡片、三个辅助入口及底部安全区适配。
- 已完成点单、购物车、积分商城的追加修复与 `syncCart` 返回契约统一。
- 已通过目标 `node --check`、46/46 `npm test`、目标 `git diff --check` 与任务上下文校验。
- 待在微信开发者工具部署 `syncCart`、`getCartList`、`benefitService`、`getUserInfo`（云端安装依赖），创建权益三字段复合索引，并执行窄屏、大字号和真实点击人工验收。
