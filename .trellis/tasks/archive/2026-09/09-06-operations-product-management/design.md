# 技术设计：运营工作台商品管理

## 1. Architecture

采用“受保护管理页面 + 管理领域云函数 + 公共详情读取 + 共享规格纯函数”的结构，继续以 `goods` 为唯一商品源。

```text
管理员商品列表/编辑页
  -> staffService capability 保护
  -> catalogAdminService 再次校验唯一 admin
  -> goods（全部状态、管理版本 CAS）

顾客商品列表 -> getGoodsList -> goods(status=1)
顾客商品详情 -> getGoodsDetail -> goods(status=1)
规格/购物动作 -> 共享客户端规格模块 -> syncCart -> goods 最新合同重算
```

- `pages/product-management` 从占位页升级为管理列表，负责搜索、状态筛选、游标分页和上下架意图。
- 新增 `pages/product-edit` 作为独立受保护编辑页；新增和编辑共用一套表单、图片槽位和规格编辑器。
- 新增 `pages/goods-detail` 作为顾客详情页；商品卡片点击进入详情，原“选规格”操作继续阻止冒泡并保留快捷购买入口。
- 从现有 `pages/goods/goods.js` 提取无页面依赖的规格默认值、选择校验、展示与价格预估纯函数；详情页和列表规格弹层共同复用。交易提交继续调用现有 `syncCart`，不复制服务端计价。

## 2. Goods Contract

在既有字段上做加法扩展：

- `imageUrl: string`：必填主图，保持现有顾客端和订单快照兼容。
- `detailImageUrls: string[]`：0–2 个详情图云文件 ID；旧数据缺失时归一化为 `[]`。
- `version: non-negative integer`：仅表示管理内容版本。旧数据缺失时读作 `0`；新建为 `1`；管理编辑或上下架成功后加一。销量更新不改变该版本。
- `priceCents` 是权威基础价格；`price` 由服务端投影为元兼容值。
- `searchText` 由规范化后的名称与描述派生。
- `status`、`buyCount`、`createdAt`、`updatedAt`、`version` 均不可作为普通商品表单的可信输入。

`specConfig` 只允许固定键：`size`、`filling`、`card`、`candle`、`mention`、`packaging`、`cream`。其中 `size`、`packaging`、`cream` 为 `{ name, priceDeltaCents }` 选项数组，其余为非空字符串数组。每组至少一个选项；名称规范化后不可重复；金额必须是有限安全整数分并处于业务上限内。

新商品表单预填当前七类规格的合法默认模板，但管理员可以逐项修改；默认模板只是编辑起点，不是顾客端可购买兜底。

## 3. Cloud Functions

### catalogAdminService

所有 action 先从 `cloud.getWXContext().OPENID` 获取身份，再查询 `roles`，且仅恰好一条 `role === 'admin'` 记录时授权。

- `list({ status?, keyword?, cursor?, pageSize? })`：返回全状态管理投影，按 `updatedAt DESC, _id DESC` 稳定分页；验证筛选、关键词和签名游标。
- `get({ goodsId })`：返回完整可编辑 DTO；不暴露无关数据库字段。
- `create({ product })`：验证完整商品合同，在事务或单次原子写入中强制 `status=0`、`buyCount=0`、`version=1`，并生成服务端字段。
- `update({ goodsId, expectedVersion, product })`：事务内重读商品，以缺失版本 `0` 兼容比较；保持状态、销量和创建时间不变，成功后版本加一。
- `setStatus({ goodsId, expectedVersion, status })`：只接受 `0|1`。上架时对数据库中的完整商品重新执行可售校验；事务比较管理版本，成功后更新状态、时间和版本。

响应保持 `{ success, data?, code?, errMsg? }`。参数错误、无权限、商品不存在、图片非法、版本冲突和不可上架分别映射稳定业务码；未知数据库异常只对客户端返回通用中文提示。

### getGoodsDetail

仅接受合法 `goodsId`，只查询 `status === 1`。返回与列表/购物车兼容的公共字段、规范化 `detailImageUrls` 和严格 `specConfig`；缺失或下架统一返回不可用结果，不暴露管理版本及系统字段。页面 `onLoad` 加载，在重新显示且可能发生导航往返时刷新，过期响应不能覆盖当前商品。

## 4. Concurrency and Atomicity

- 管理编辑和上下架请求必须携带最后读取到的 `expectedVersion`；云函数在事务中重读并比较，冲突返回 `VERSION_CONFLICT`，不部分写入。
- 管理版本只跟踪管理员内容变更，订单事务更新 `buyCount` 不增加管理版本，避免正常销量变化导致编辑表单持续冲突。
- 商品编辑不允许同时改变 `status`；发布动作独立调用 `setStatus`，确保上架前使用数据库最终内容重新校验。
- 页面遇到版本冲突时保留用户输入，提示重新加载最新商品，不自动覆盖或静默重试写入。

## 5. Image Flow and Storage Boundary

1. 编辑页用 `wx.chooseMedia` 选择图片，客户端先检查数量、扩展名和大小并压缩/提示，但不把客户端校验视为安全边界。
2. 上传到专用且不可预测文件名路径，如 `product-images/<date>/<random>.<ext>`；保存云文件 ID，不保存临时 URL。
3. `catalogAdminService` 对每个图片引用验证字符串形态、当前 CloudBase 环境、允许路径、去重及 1+2 数量限制；主图不可为空。
4. 商品记录只有在完整校验通过后写入。上传成功、保存失败或用户取消时可能产生孤立文件，本 MVP 不自动删除，避免误删共享或已保存引用。
5. 正式上线前必须另行部署并验证云存储规则，使普通用户不能向商品图片目录写入；本任务只记录规则与验证门禁，不执行生产发布。

## 6. Client State and UX

管理列表持有 `keyword`、`statusFilter`、`cursor`、`hasMore`、`loading`、`error`、请求序号和单商品操作状态；新查询替换、加载更多追加，陈旧响应被丢弃。编辑页持有原始版本、表单、字段错误、上传状态、提交状态和脏状态。

详情页图片数组恒为 `[imageUrl, ...detailImageUrls]`，使用 `swiper` 且 `autoplay="false"`，展示当前页/总数。详情页的规格、数量和预估价格均为页面派生状态；购买按钮仅在 `specConfig` 完整、选择有效且未提交时可用。

页面仅提交商品 ID、规格选择和数量意图。加入购物车和立即购买沿用现有 `syncCart`、购物车读取及结算路由合同；服务器仍负责确认商品上架、规格存在和最终整数分金额。

## 7. Compatibility and Indexes

- 读取旧商品时将缺失 `detailImageUrls` 归一化为 `[]`，缺失 `version` 归一化为 `0`；不要求生产迁移即可开发和灰度验证。
- 更新 `config/goods.schema.json`、接口定义、数据库说明和 `config/foundation.indexes.json`，保持 schema/manifest 完全一致。
- 管理列表需要与查询形态匹配的复合索引，至少覆盖状态筛选与 `updatedAt/_id` 稳定排序；具体签名在实现前依据 CloudBase 查询限制固化并以合同测试校验。
- 旧客户端忽略新增详情图和版本字段；历史订单/购物车快照不回填。

## 8. Failure and Rollback

- capability 或管理授权失败：清空管理数据并安全退出；服务端永远不依赖入口隐藏授权。
- 详情商品下架或不存在：显示不可售状态并返回商品列表，不展示缓存商品为当前可售。
- 图片上传失败与商品保存失败分开反馈；已上传文件不代表商品已保存。
- 功能回滚可隐藏商品管理和详情路由、恢复列表快捷规格入口；新增字段为加法，既有商品列表与交易服务继续可读。
- 生产部署、存储规则和真实数据变更由后续单独授权任务执行。
