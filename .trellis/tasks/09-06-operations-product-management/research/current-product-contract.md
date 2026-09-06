# Current Product Contract Evidence

## Existing anchors

- `miniprogram/pages/product-management/`：现有受保护占位页，使用运营页面 capability 保护模式。
- `miniprogram/pages/goods/goods.js`：现有商品列表、七类规格选择、加入购物车与立即购买客户端流程。
- `cloudfunctions/getGoodsList/`：当前公共商品列表只读取 `status = 1`，并输出白名单商品投影。
- `cloudfunctions/syncCart/`：服务端按最新商品和规格合同验证购物车写入及金额。
- `config/goods.schema.json`、`config/spec.interface.ts`：现有 goods 与固定规格结构声明。
- `miniprogram/pages/profile/profile.js`：当前 `wx.cloud.uploadFile` 使用示例，可参考交互但不能作为商品管理授权边界。

## Planning implications

- `goods` 必须继续作为唯一商品与规格源；详情页和管理页不能维护可购买静态兜底。
- 主图继续使用 `imageUrl` 保持兼容，详情图采用加法字段。
- 管理写入需要新领域服务，不能复用只读列表函数绕过管理员授权。
- 详情页购买应抽取并复用既有规格逻辑，同时继续让 `syncCart` 负责最终状态、规格与价格校验。
- 管理编辑需要独立版本字段；销量更新不应制造管理编辑冲突。
