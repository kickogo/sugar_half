# JavaScript Data Safety

项目运行时代码是 JavaScript；`config/*.interface.ts` 仅提供数据结构参考，不会保护线上输入。

## 边界校验

- 云函数结果先验证 `res.result`、`success` 和期望字段类型。
- dataset 值可能被字符串化，ID 比较前统一类型。
- 数量必须使用 `Number.isInteger(value) && value > 0`；金额还需 `Number.isFinite`。
- 数组使用前确认 `Array.isArray`，可选对象提供明确默认值。
- 不使用可选链掩盖关键数据缺失；订单、价格、身份等字段缺失应失败。

## 数据模型

- 商品、购物车、订单规格以 `config/*.interface.ts` 和 schema 为合同。
- 新增或重命名字段必须同步：接口、schema、种子数据、云函数映射、页面映射、数据库说明。
- 订单保存下单时快照，后续商品改名或下架不应改变历史订单。
- 时间统一为毫秒时间戳，金额上线支付前统一为整数分。

## 禁止模式

- 不信任客户端传入的 `openid`、价格、积分、状态或拥有者字段。
- 不用松散真值判断校验数字；`-1`、`Infinity` 等都可能为真。
- 不让同一字段在部分路径是对象、部分路径是拼接字符串；当前 `cart.spec` 文档与实现差异应在重构中统一。
