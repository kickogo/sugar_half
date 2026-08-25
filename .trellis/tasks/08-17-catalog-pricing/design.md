# Technical Design

## Scope

本阶段统一商品列表、首页推荐、规格和金额合同。`goods` 集合是商品名称、图片、上下架、分类、推荐、新品时间、规格和基础价的唯一来源；购物车和订单只保存必要快照，并始终保留 `goodsId`。

## Canonical Data Contract

### Goods

- 新写入以 `priceCents`（整数分）为基础价，保留 `price`（元）供旧版本只读兼容。
- 新写入的带价规格选项使用 `priceDeltaCents`；读取旧 `option.price` 时转换为整数分。
- 增加 `searchText`，由规范化后的 `name + desc` 生成；客户端不得提交或维护该字段。
- `createdAt`、`updatedAt` 使用毫秒时间戳。旧商品缺失 `createdAt` 时由迁移补齐，在迁移完成前新品查询采用确定性的兼容排序。
- 对外 Goods DTO 至少包含 `goodsId`、`name`、`priceCents`、格式化展示所需字段、`imageUrl`、`desc`、`category` 和规范化后的 `specConfig`。

### Spec

- 固定规格键仍为 `size/filling/card/candle/mention/packaging/cream`。
- 前端只使用服务端返回的 `specConfig`；缺失或无效配置显示不可购买状态，不回退到硬编码规格。
- `syncCart` 与 `quickOrder` 继续以数据库商品重新校验和计价。由于云函数独立部署，双方使用同一组 fixture 做合同一致性测试，防止算法漂移。

## APIs

### getGoodsList

请求：

- `category?`: 精确分类 ID。
- `keyword?`: 去首尾空白、限制长度并转义后的名称/描述关键词。
- `cursor?`: 服务端签发的不可解释游标。
- `pageSize?`: 默认 20，设置安全上限。

响应：`{ success, data: { items, nextCursor, hasMore }, code?, errMsg? }`。

- 云函数始终约束 `status=1`，在数据库侧完成分类和关键词过滤。
- `searchText` 用于名称与描述匹配；当前商品规模使用受控正则查询，后续规模超过数据库扫描预算时再替换为专用全文检索，不改变页面合同。
- 默认按 `buyCount desc, _id asc` 稳定排序；游标包含排序值和 goodsId，避免新增商品导致 offset 重复或遗漏。
- 空页是成功响应；非法参数返回稳定错误码；查询失败与空数据必须区分。

### Homepage projection

扩展推荐查询为首页投影，同时兼容现有购物车推荐消费者：

- `hotProducts`: `status=1`，优先 `isRecommend=true`，再按 `buyCount desc`，固定上限。
- `newProducts`: `status=1`，按 `createdAt desc`，固定上限。
- 过渡响应保留当前推荐数组字段，新增首页 sections；首页切换后再由后续版本决定是否移除旧形状。

## Client State

### Goods page

- 状态拆分为 `items/loading/loadingMore/refreshing/empty/error/hasMore/nextCursor/query`。
- 分类或关键词变化时递增请求版本、清空游标并从第一页加载；旧响应不得覆盖新查询。
- 触底仅在 `hasMore && !loadingMore` 时请求下一页，并按 `goodsId` 去重合并。
- 金额展示和规格预览全程使用整数分，最后统一格式化为元字符串。

### Homepage and cart

- 首页移除 `hotProducts/newProducts` 静态商品数组，加载服务端 sections，并提供 loading/empty/error 状态。
- 购物车移除 `SPEC_OPTIONS` 购买兜底；历史购物车可展示已有快照，但缺少有效商品规格时不能继续编辑或重新加入。
- 页面不把预览金额视为可信订单金额；最终金额仍由云端重算。

## Compatibility and Migration

- 读取顺序：整数分新字段优先，旧元字段仅作兼容转换；所有转换使用 `Math.round(value * 100)` 并校验安全整数。
- 提供可测试的数据规范化/迁移脚本：默认 dry-run，输出拟更新数量与错误记录；显式 apply 才新增字段，不删除旧字段。
- `config/goods_data.json`、JSON schema 和 TypeScript 接口同步更新，作为新环境导入基线。
- 旧购物车/订单的价格快照继续可读；本阶段不批量重写历史订单。

## Indexes and Deployment

- 为上架商品的分类列表、销量排序、推荐排序和新品排序补充所需复合索引，并记录 CloudBase 控制台创建步骤。
- 上线顺序：兼容读取与数据迁移 → 索引 → 查询云函数 → 商品页/首页/购物车 → 收紧无规格兜底。
- 回滚只回退云函数与小程序版本；新增字段与索引可保留，不执行破坏性数据回滚。

## Error and Observability Contract

- 保持 `{ success, data?, code?, errMsg? }` 外层结构。
- 至少覆盖 `INVALID_QUERY`、`INVALID_CURSOR`、`GOODS_UNAVAILABLE`、`INVALID_SPEC`、`INTERNAL_ERROR`。
- 日志只记录查询形状、游标摘要、结果数和稳定错误码，不输出完整用户输入或商品/购物车记录。
