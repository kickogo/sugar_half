# Cloud Function Directory Structure

## 当前结构

每个云函数位于 `cloudfunctions/<functionName>/`，入口固定为 `index.js`，依赖声明在同目录 `package.json`：

```text
cloudfunctions/
├── getRecommendGoods/   # 推荐商品查询
├── getCartList/         # 当前用户购物车查询
├── syncCart/            # 购物车增删改
├── quickOrder/          # 服务端计价与创建订单
├── getUserInfo/         # 当前用户资料
└── manageScores/        # 积分查询变更与兑换
```

参考实现：`cloudfunctions/quickOrder/index.js`、`cloudfunctions/manageScores/index.js`。

## 新增云函数

- 文件夹和云函数名使用 lowerCamelCase，与 `wx.cloud.callFunction({ name })` 完全一致。
- `index.js` 只负责：解析事件、获取微信上下文、校验、调用领域步骤、构造统一响应。
- 集合读写留在云函数端；页面不得直接承担订单、积分或权限敏感写入。
- 单函数内的复杂步骤提取为命名函数，例如 `recalculatePrice`、`createOrder`，避免在 `exports.main` 堆积流程。
- 当前没有共享 npm 包；创建跨函数公共代码前先确认微信云函数部署是否会正确包含它，不能假设兄弟目录可直接 require。

## 配置和数据契约

- `config/*.interface.ts` 是开发期字段参考。
- `config/*.schema.json` 与 `*_data.json` 用于云数据库结构和种子数据。
- 修改集合字段时同步更新接口、schema、示例数据和 `config/数据库结构说明.md`。
- 环境 ID 由 `miniprogram/app.js` 的 `globalData.env` 统一配置，业务页面不得重复硬编码。

## 避免

- 不在仓库提交 `cloudfunctions/*/node_modules/`；根 `.gitignore` 已排除。
- 不把用户 `openid`、价格、积分余额或资源所有权当作客户端可指定字段。
- 不在页面和云函数分别维护两套规格价格常量；价格最终解释权必须在云端。
