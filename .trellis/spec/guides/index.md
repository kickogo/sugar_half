# Project Thinking Guides

| 指南 | 何时阅读 |
| --- | --- |
| [Cross-Layer Thinking](./cross-layer-thinking-guide.md) | 修改商品、规格、购物车、订单或积分链路 |
| [Code Reuse Thinking](./code-reuse-thinking-guide.md) | 发现页面/云函数重复常量、映射或请求代码 |

本项目最容易出错的是“页面展示值”和“云端可信值”混用。任何跨层功能都要追踪：页面输入 → 云函数校验 → 数据库存储 → 查询映射 → 页面展示。
