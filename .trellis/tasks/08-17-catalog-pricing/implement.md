# Implementation Plan

## 1. Contract and Fixtures

- [x] 更新 goods/spec TypeScript 接口、JSON schema 和 `goods_data.json`，增加整数分金额、搜索文本和时间字段。
- [x] 建立商品/规格规范化纯函数与 legacy fixture，覆盖元转分、非法金额、缺字段和规格选项转换。
- [x] 为 `syncCart` 与 `quickOrder` 增加相同 fixture 的计价一致性测试。

## 2. Compatibility Migration

- [x] 实现默认 dry-run 的商品兼容迁移工具，生成 `priceCents`、`priceDeltaCents`、`searchText`、`createdAt/updatedAt`。
- [x] 验证重复执行幂等，显式 apply 不删除旧字段，异常商品单独报告。
- [x] 记录 CloudBase 复合索引和迁移执行/回滚步骤。

## 3. Catalog APIs

- [x] 将 `getGoodsList` 改为可注入 core + handler，校验 category/keyword/cursor/pageSize。
- [x] 实现 `status=1` 的服务端分类、名称+描述搜索和稳定游标分页。
- [x] 规范化 Goods DTO 与 Spec DTO，所有金额以整数分返回。
- [x] 扩展首页商品投影，返回热门与新品，同时维持购物车推荐的过渡兼容。
- [x] 覆盖空页、最后一页、非法游标、重复排序值、查询失败和旧商品读取测试。

## 4. Mini Program Consumers

- [x] 商品页接入服务端 query/cursor，处理首次加载、筛选重置、搜索竞态、加载更多、空态和错误重试。
- [x] 商品页规格预览改为整数分计算与统一格式化，删除静态商品和规格购买兜底。
- [x] 首页从云函数加载热门/新品，移除对应静态商品数组并增加 loading/empty/error UI。
- [x] 购物车规格编辑和推荐加购只消费商品 DTO；无有效规格时禁止购买并提示刷新。
- [x] 购物车汇总使用整数分，避免浮点累计。

## 5. Verification

- [x] 自动化验证同一 fixture 在商品预览、购物车同步和快速下单得到相同 `priceCents`。
- [ ] 验证数据库商品变更可反映到首页和商品页，无静态数组同步需求。
- [ ] 验证分类、名称/描述搜索、多页加载、空数据、失败重试和响应竞态。
- [x] 验证旧 goods/cart/order 可读，迁移 dry-run/apply/re-run 可预测且无删除。
- [x] 运行 Node tests、JSON 解析和业务 JS `node --check`。
- [x] 由独立 trellis-check 检查规格一致性、跨层金额流与 P0/P1 finding。

## Manual Gates

- [ ] 在 CloudBase 测试环境执行迁移 dry-run，人工核对拟更新数量后再 apply。
- [ ] 在 CloudBase 控制台创建并确认查询所需复合索引已生效。
- [ ] 微信开发者工具检查首页、搜索、分类、触底分页、规格弹窗和购物车显示。
