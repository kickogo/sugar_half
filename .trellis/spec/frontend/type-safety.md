# JavaScript Data Safety

项目运行时代码是 JavaScript；`config/*.interface.ts` 仅提供数据结构参考，不会保护线上输入。

## 命名与接口字段

- JS、JSON 对象字段和云函数入参使用小驼峰。列表使用复数或 `List` 后缀，布尔值可用 `is`、`has`、`can` 开头。常量使用大写下划线，如 `MAX_QUANTITY`。
- WXML 属性用小写连字符。通过 `data-goods-id="{{item.goodsId}}"` 传值时，在处理函数中读取 `event.currentTarget.dataset.goodsId`。
- 旧文档数据库使用小写下划线集合名和小驼峰业务字段，保留系统字段 `_id`。商品接口将商品主键映射到 `goodsId`，购物车记录的 `_id` 与 `goodsId` 含义不同。
- 从 `res.result` 读取云函数结果。成功时检查 `success === true` 和相应的 `data` 结构，失败时按约定处理 `code` 和 `errMsg`。详见[错误处理约定](../backend/error-handling.md)。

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

## PostgreSQL 环境文件上传

微信 `uploadFile` 的 `cloudPath` 首段使用桶名，返回文件 ID 必须属于目标环境、同一个桶和本次提交的对象路径。头像和商品图统一通过 `services/storage.js` 上传，证照保存和发布前校验 `content/` 目录。持久化使用经过核对的原始文件 ID，临时链接只能用于展示。测试时不要把真实账号信息或存储凭据放入示例数据。
