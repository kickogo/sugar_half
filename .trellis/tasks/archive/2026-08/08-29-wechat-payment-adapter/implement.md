# 微信支付适配器实施计划

## Phase 1 — 合同与兼容 schema

- 新增 adapter、attempt/provider 状态、错误码和规范化结果。
- 移除旧 `operate/pay` 直接成功合同；页面支付动作改为预支付意图。
- 更新 `config/order.interface.ts` 表达 `disabled | test | production` 与支付确认事实。
- 对 `payment_attempts` 做加法 schema/索引；兼容旧 test 记录，不补造微信交易号。
- 验证旧订单读取、非支付迁移、schema 和索引。

## Phase 2 — 配置、密码学和 adapter

- 实现集中配置、feature flag、secret resolver 和 production fail closed。
- 实现 API v3 Authorization 签名、小程序支付签名、微信响应/通知验签和 AES-GCM 解密。
- 实现脚本化 test adapter 与 WeChat v3 JSAPI/查单 adapter；HTTP transport 可注入，测试不访问真实微信。
- 使用测试专用 RSA/APIv3 材料覆盖成功、篡改、错 key id、错 associated data。

## Phase 3 — 支付尝试与收敛

- 实现稳定 attemptId/outTradeNo 和“一单最多一个 active unknown”。
- 事务创建/复用 attempt，外呼后条件更新；超时保留查单能力。
- 新增本人主动查询和受保护补偿核心。
- 实现 `{headers, rawBody}` 通知处理器，完成验签、解密和业务字段核对。
- 统一成功事务写 attempt、订单、历史、销量、outbox/通知；冲突进入安全/人工审查。
- 禁止旧 `transition(..., 'pay')` 成功捷径。
- 覆盖并发、重复、乱序、丢通知、查单竞态及所有伪造矩阵。

## Phase 4 — 小程序流程

- 新增共享 payment service：预支付、`wx.requestPayment`、查单和错误分类。
- checkout 创建订单后支付；取消/未知仍保留订单并进入详情。
- order-detail 替换“测试支付”为“立即支付”，复用同一 service。
- 增加加载、取消、失败、确认中、刷新状态与重复点击保护。
- mock requestPayment 的 success/fail/cancel/timeout，断言客户端不写 PAID。

## Phase 5 — 质量门与交付

- 运行统一测试、orderService 测试、页面测试和微信开发者工具编译。
- 检查云函数运行依赖、日志脱敏、HTTP 超时、指标、安全事件和 unknown 补偿。
- 更新配置说明中“规划字段”状态，但不提交真实值。
- 输出 T13 部署清单：安全引用、商户绑定、HTTPS notify、raw body、production flag、小额验收。
- 验证 rollback：关闭新支付，在途回调/查询仍收敛。

## 预计影响文件

- `cloudfunctions/orderService/index.js`
- `cloudfunctions/orderService/core.js`
- `cloudfunctions/orderService/payment/**`
- `cloudfunctions/orderService/test/**`
- `cloudfunctions/orderService/package.json`
- `config/payment_attempts.schema.json`
- `config/order.interface.ts`
- 必要的加法迁移/索引文档
- `miniprogram/services/payment.js`（或项目等价目录）
- `miniprogram/pages/checkout/**`
- `miniprogram/pages/order-detail/**`
- `config/生产外部配置填写说明.md`

## 提交建议

1. `feat(payment): add payment contracts and schema`
2. `feat(payment): add wechat v3 and test adapters`
3. `feat(payment): converge notify and query safely`
4. `feat(payment): connect requestPayment flow`
5. `test(payment): cover idempotency and hostile callbacks`

每阶段 production flag 保持关闭且非支付流程可回归；不得提交真实配置值。

## 完成定义

- PRD 每项 acceptance criterion 有自动化或明确人工证据。
- `trellis-check` 通过 spec、lint/type-check、测试、跨层数据流、复用和一致性检查。
- test adapter E2E 通过；production 缺参稳定关闭。
- 真实小额支付明确留给 T13，不冒充 T02 完成证据。
