# 微信支付 API v3 调研与代码现状

## 官方接口依据

- [JSAPI/小程序下单](https://pay.wechatpay.cn/doc/v3/merchant/4012791897)：`POST /v3/pay/transactions/jsapi` 返回 `prepay_id`。
- [小程序调起支付](https://pay.wechatpay.cn/doc/v3/merchant/4012791898)：`wx.requestPayment` 所需字段；客户端返回不能作为最终支付事实。
- [小程序支付开发指引](https://pay.wechatpay.cn/doc/v3/merchant/4012791911)：调起后应由服务端查询和支付通知确认状态。
- [API v3 总体说明](https://pay.wechatpay.cn/doc/v3/merchant/4012081606)：RSA-SHA256 签名、微信支付材料验签、APIv3 key 解密。
- [API v3 请求签名](https://pay.wechatpay.cn/doc/v3/merchant/4012365336)：`WECHATPAY2-SHA256-RSA2048` Authorization 格式。
- [小程序支付签名](https://pay.wechatpay.cn/doc/v3/merchant/4012365341)：AppID/timeStamp/nonceStr/package 四行消息签名。
- [微信支付签名验证](https://pay.wechatpay.cn/doc/v3/merchant/4012365342)：使用响应/通知头、原始 body 和匹配公钥验签。
- [支付成功通知](https://pay.wechatpay.cn/doc/v3/merchant/4012791861)：通知可能重复，须幂等并先验签后解密。
- [回调报文解密](https://pay.wechatpay.cn/doc/v3/merchant/4012071382)：AES-256-GCM 的 nonce/associated_data/ciphertext。
- [商户订单号查询](https://pay.wechatpay.cn/doc/v3/merchant/4012791900)：用于通知丢失和结果未知补偿。

## 当前实现证据

- `cloudfunctions/orderService/index.js` 的 `transition()` 在客户端 `pay` 时直接写 PAID、销量、通知和 attempt，没有微信事实核验。
- `cloudfunctions/orderService/core.js` 把 pay 当作普通状态迁移动作。
- `cloudfunctions/orderService/test/index.test.js` 断言客户端 pay 后立即成功，测试合同需要替换。
- `config/payment_attempts.schema.json` 仍是测试支付结构，缺 outTradeNo、provider transaction、查询/回调和冲突事实。
- `config/order.interface.ts` 把 `paymentMode` 固定为 test。
- checkout/order-detail 明示“测试支付”，详情按钮调用普通 operate。
- `config/cloudbase.production.env.example` 已声明完整支付配置和关闭的 flag，无需创造新 env 名称。

## 结论

1. 客户端只能请求预支付/查询，不能触发 PAID。
2. 通知与查询共用一个幂等收敛函数。
3. 验签必须使用原始 body，HTTP 层不得重序列化。
4. 外呼超时不等于下单失败，应以固定 outTradeNo 先查单。
5. flag=false 只阻止新支付，不关闭在途消费者。
6. production 缺配置 fail closed，test 不能成为降级路径。
7. 真实 notify URL/安全引用由 T13 配置；T02 完成 handler、crypto 和受控测试。
