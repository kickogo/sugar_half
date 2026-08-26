# 实施清单

1. [x] 梳理云函数响应、错误 code、日志字段，抽取兼容公共规范。
   - 新增 `cloudfunctions/_shared/observability.js`，仅记录 action、哈希标识、耗时和错误 code。
   - 已迁移 `orderService`、`benefitService` 的关键日志，并覆盖日志字段白名单测试。
2. [x] 为商品、订单、积分/权益列表补齐 cursor 分页、防重复请求及 loading/empty/error/retry 状态。
   - `benefitService.listBenefits` 使用用户隔离的 `createdAt + _id` 游标，并限制 pageSize；非法参数返回稳定错误码。
3. 为关键查询补充索引与部署说明，验证积分兑换幂等和事务边界。
4. 统一核心页面品牌 token、导航标题、图片占位与安全区布局。
5. [x] 增补核心逻辑测试及弱网/窄屏验收清单，执行全部质量命令。
   - 已执行共享日志、订单、积分权益测试；弱网/窄屏仍需微信开发者工具真机验收。

## 验证命令

- `npm test`
- `node --check <changed-js-files>`
- `python ./.trellis/scripts/task.py validate 08-17-quality-ux`
- `git diff --check`

## 风险文件与回滚点

- 风险文件：`cloudfunctions/*`、`miniprogram/pages/{goods,orders,scores}/*`、配置 schema/部署文档。
- 回滚点：每个云函数发布版本和小程序页面提交前保持可独立还原；不删除既有数据。

## start 前检查

- [x] PRD、设计、实施清单和 JSONL 已准备
- [x] 不改变已确认业务规则
- [x] 自动化验证命令可执行
