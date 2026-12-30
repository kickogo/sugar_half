# 点单页实现约定

## Scope

商品页（`miniprogram/pages/goods/goods.*`）采用“门店信息 → 取货方式 → 搜索 → 分类侧栏 + 商品列表”的单一任务流。

## Scenario: 规格加购与立即购买

### 1. Scope / Trigger

- 适用于 `miniprogram/pages/goods/goods.*` 调用 `syncCart` 后进入购物车或结算页的链路。
- 该链路跨越页面、云函数和 `cart` 集合；任何请求或响应字段变化都必须同步更新本节与回归测试。

### 2. Signatures

```js
const cart = require('../../services/cart')
await cart.sync({ items: [{ goodsId, spec, quantity: 1 }] })
// => { success: true, data: { cartItemId: string } }

await cart.list()
// => { result: { success: true, data: Array<CartItem> } }
```

- `syncCart` 的新增、同规格合并和按 `_id` 更新路径都必须返回最终记录的 `cartItemId`。
- 结算页入口为 `/pages/checkout/checkout?ids=<encodeURIComponent(cartItemId)>`。

### 3. Contracts

- `getGoodsList` 仍由服务端执行分类、关键词和游标分页；页面只负责传递 `category`、`keyword`、`cursor`、`pageSize`。
- 商品卡片使用 DTO 的 `goodsId`、`name`、`desc`、`priceText/priceCents`、`imageUrl`、`specConfig`。
- 规格确认继续调用 `syncCart`，价格展示由整数分格式化，客户端不得信任外部价格字段。
- `syncCart` 的新增、同规格合并和按 `_id` 更新路径均返回 `data.cartItemId`；立即购买只使用该服务端 ID 跳转结算页。
- 为兼容尚未部署返回 ID 的旧版 `syncCart`，写入成功但缺少 ID 时只读调用 `getCartList`，按 `goodsId + specData` 精确匹配唯一记录；不得再次调用 `syncCart` 创建重复项。
- 通过 `utils/order-mode.js` 保存取货偏好，仅允许 `pickup` 或 `delivery`。点单和购物车在 `onShow` 同步。结算读取偏好后以服务端配送能力为准，提交仍使用 `STORE_PICKUP` 或 `DELIVERY`。
- 配送不可用时，原选配送的顾客需明确确认自提才能提交。重新报价应清除旧配送费，结果返回前禁止提交。地址簿的迟到响应不能覆盖手填地址。

购物车首屏只保留当前履约方式和继续点单入口。结算页已有履约方式选择时，不在购物车重复显示“结算时可更改”等说明。

购物车的数量范围为 1 到 99。写入未完成或结果未确认时禁止结算。单独刷新推荐列表需保留购物车选择。旧单层规格字符串只有在七项齐全时才用于精确匹配。双层商品使用结构化规格，filling 为上层，filling2 为下层。选择、购物车合并、加购和订单快照必须区分两层，缺任一层时需重新选取。

本地旧后端的 `cloudfunctions/syncCart/package.json` 仍须声明 `wx-server-sdk`。新环境的 `mp_syncCart` 使用相同客户端请求，远端响应与数据模型需单独验收。

### 4. Validation & Error Matrix

| 条件 | 必须行为 |
| --- | --- |
| 当前商品为空、规格缺项或值不在 `specConfig` 中 | 不调用云函数，显示规格提示 |
| 已有加购/购买请求尚未结束 | 忽略重复点击，不重复写入 |
| `syncCart.success !== true` | 显示服务端错误，保留弹窗供重试 |
| 新响应含非空 `data.cartItemId` | 使用该 ID 加购完成或进入结算 |
| 旧成功响应缺少 ID | 只读调用 `getCartList`，按 `goodsId + 完整规格` 唯一匹配 |
| 旧响应回查得到 0 条或多条匹配 | 停止结算并显示可恢复错误，不得再次写入 |
| `-504002` / `Cannot find module 'wx-server-sdk'` | 原样进入失败态；重新部署对应云函数并安装依赖 |
| `wx.navigateTo` 失败 | 显示进入结算失败提示，允许用户从购物车继续 |

### 5. Good / Base / Bad Cases

- Good：选择全部合法规格后点击“立即购买”，`syncCart` 返回 ID，页面只写入一次并携带编码后的 ID 跳转。
- Base：云端仍是旧成功响应；页面回查购物车得到唯一匹配项后继续结算，不产生重复记录。
- Bad：规格值虽非空但不属于服务端选项；页面必须在调用云函数前拒绝。
- Bad：云函数因依赖缺失无法启动；购物车不会产生记录，部署成功后需要用户重新加购。

### 6. Tests Required

- 断言新增、同规格合并、按 `_id` 更新三条 `syncCart` 路径均返回对应 `cartItemId`。
- 断言合法规格下“加入购物车”和“立即购买”各自绑定正确，结算 ID 使用 `encodeURIComponent`。
- 断言旧成功响应只触发一次 `syncCart`，再通过 `getCartList` 唯一匹配继续结算。
- 断言规格缺项、非法完整规格、重复点击、回查无匹配/多匹配均不会产生额外写入。
- 断言云函数拒绝或启动失败时页面进入显式错误态，而不是空购物车或成功提示。

### 7. Wrong vs Correct

#### Wrong

```js
await callSyncCart();
if (!cartItemId) await callSyncCart(); // 可能重复加购
```

#### Correct

```js
const result = await callSyncCart();
const cartItemId = result.data?.cartItemId || await findUniqueCartItemReadOnly();
if (!cartItemId) throw new Error('暂时无法进入结算，请从购物车继续');
```

## Page Validation

- 请求版本号必须丢弃过期响应，避免切换分类或搜索时旧数据覆盖新数据。
- `specConfig` 缺失、规格不完整或选中值不属于服务端选项时，禁止加购并给出可见提示。
- 加购和立即购买共享提交锁，云函数返回前不得重复写入购物车。
- 商品无结果、加载失败、加载更多状态必须分别呈现，不能与空列表混淆。

## UI Convention

- 点单商品卡优先显示中文名。中英文标题合计最多两行，保留风味、最早自提时段或备货时间。缩小按钮外观时，「选规格」和「＋」的可点区域仍至少 44 × 44 像素。用 320 像素宽长中文名和带小数的价格检查溢出，用 338 × 732 对照首屏。只有各组规格都唯一时可以直接加购。
- 图鉴「查看全部蛋糕」通过 `pages/goods/catalog-intent.js` 传递一次性重置请求。首次进入和复用点单页都只刷新一次，切换失败清除请求，保留配送偏好。普通切换底栏不主动清除筛选。
- 点单翻页时按 `goodsId` 去重，只分组追加新商品，保持已有顺序。相邻同类共用标题，非相邻同类使用独立滚动锚点。相关场景见 `test/club-catalog.test.js`。
- 底部 TabBar 商品入口文案使用“点单”；历史图标资源可继续沿用“全部商品”文件名以保持兼容。
- 购物车是第 4 个底栏入口。首页、点单、图鉴和商品详情使用 `wx.switchTab` 进入。「我的」不重复摆放购物车。订单中心在会员资产下方、活动海报上方独占一行，海报隐藏后仍可用。通过 `wx.navigateTo` 打开，返回时回到「我的」。兑换记录在「我的服务」标题右侧。见 `test/club-navigation.test.js` 和 `test/preview-wxml.test.js`。
- 分类横幅的商家图按 3∶1 展示。未上传图片时使用 2.4∶1 的图文横幅，首件商品占右侧近方形区域。默认标题并入横幅，自定义标题、隐藏横幅或搜索时保留独立分类名。
- 用 `utils/cart-activity.js` 跟踪已经发出的购物车写入。切页后，读取购物车和更新角标前等待这些请求结束，写入失败也要重新查询，不重放写入。角标按商品总件数显示，超过 99 显示 99+，空车时清除。结算栏只计算勾选项。单次从结算返回，只恢复原勾选且依然存在的记录。见 `test/cart-ui.test.js`。
- 页面底部和滚动容器需预留安全区，避免 TabBar 遮挡最后一项商品。

## 搭配购买与结算

- 购物车使用 `getRecommendGoods({ scene: 'cart' })`。按 `goodsId` 排除车内同款，新增或移除成功后重算，单独重试保留勾选。刷新中忽略旧推荐点击，空列表隐藏整栏，读取失败提供重试。
- 普通推荐沿用规格加购。加价购经顾客确认后由 `requestAddon(ids, addon)` 一次性传给对应结算页，保留活动尺寸并允许调整单层或双层夹心。每单限一件。以结算服务返回的活动和报价为准，加载失败保留重试，失效或规格变化后清除旧报价。见 `test/cart-recommend.test.js`、`test/pairing-checkout.test.js`。

## Required Checks

- `node --check miniprogram/pages/goods/goods.js`
- WXML 标签配对检查
- `npm test`
- `git diff --check`

## 顾客订单和售后

- 订单列表和详情使用 `utils/order-view.js` 展示北京时间及订单快照。商品行小计按单价乘数量显示，订单合计使用服务端的 `totalPriceCents`。缺失金额显示待确认。
- 订单状态和退款状态分开展示。订单列表支持当前、历史和售后等筛选。订单号或商品名搜索只匹配已加载记录，如有后续分页须保留加载入口。翻页失败保留原列表和游标。
- 取消订单及申请整单退款前需确认。操作权限以服务端数据为准，页面失效后的弹窗回调不执行写入。
