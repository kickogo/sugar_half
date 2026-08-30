# 微信支付适配器技术设计

## 1. 设计依据

微信支付小程序流程为：服务端创建 JSAPI 预支付并取得 `prepay_id`，服务端生成小程序调起签名，客户端调用 `wx.requestPayment`，最终由服务端支付通知或主动查单确认支付事实。API v3 使用商户 RSA-SHA256 请求签名、微信支付公钥验证响应/通知签名、APIv3 key 对通知资源做 AES-256-GCM 解密。

官方资料与当前代码证据见 `research/wechat-pay-v3.md`。

## 2. 目标架构

```text
checkout/order-detail
        | createPayment(orderId, requestId)
        v
orderService payment facade -----> PaymentAdapter
        |                           |-- test adapter
        |                           `-- WeChat Pay v3 adapter
        | requestPayment params
        v
wx.requestPayment
        | success/fail/timeout -> queryPayment
        v
provider query ----------+
                         |
public notify handler ---+--> validate -> convergePaymentSuccess(transaction)
                                           |-- payment_attempts
                                           |-- orders/statusHistory
                                           |-- goods.buyCount (once)
                                           `-- outbox/notification (once)
```

通知公网 HTTPS 绑定属于 T13。本任务提供不依赖 `OPENID`、只接受 `{headers, rawBody}` 的纯处理入口和测试；T13 使用 CloudBase HTTP 触发器或薄包装器绑定，且必须保留原始 body。外部通知不能伪装成客户端 `cloud.callFunction` 操作。

## 3. 模块边界

建议在 `cloudfunctions/orderService/payment/` 拆分：

| 模块 | 职责 |
| --- | --- |
| `config.js` | 模式/flag 校验，经注入 resolver 解析 `*_REF` |
| `contract.js` | adapter、attempt/provider 状态和错误码 |
| `crypto.js` | 商户请求/小程序签名、微信响应/通知验签、AES-GCM 解密 |
| `wechat-v3-adapter.js` | JSAPI 预支付、查单、HTTP 超时和响应解析 |
| `test-adapter.js` | 受控脚本化结果，只在显式 test 模式构造 |
| `attempts.js` | attemptId/outTradeNo、创建/复用和状态变更 |
| `converge.js` | 验证后的成功事实事务性幂等落地 |
| `notify.js` | 原始 body/headers 验签解密并调用 converge |
| `service.js` | 创建预支付和主动查询应用服务 |

`orderService/index.js` 仅保留身份、参数归一化、错误映射和路由。

小程序新增共享 `miniprogram/services/payment.js`（若项目已有等价目录则遵循现有约定）：创建预支付、封装 `wx.requestPayment`、主动查询并返回 `CONFIRMED | PENDING | CANCELLED | FAILED`。页面不推断订单终态。

## 4. PaymentAdapter 合同

```js
class PaymentAdapter {
  async createJsapiPayment(input) {}
  async queryByOutTradeNo(input) {}
}
```

输入只含服务端可信值：`appId`、`mchId`、`description`、`outTradeNo`、`notifyUrl`、`amountCents`、`currency='CNY'`、`payerOpenid`。

创建结果：

```js
{
  providerState: 'PREPAY_READY',
  prepayId,
  requestPayment: { timeStamp, nonceStr, package, signType: 'RSA', paySign }
}
```

查询结果规范化为：

```js
{
  providerState: 'SUCCESS' | 'USERPAYING' | 'NOTPAY' | 'CLOSED' | 'PAYERROR' | 'REFUND' | 'UNKNOWN',
  appId, mchId, outTradeNo, transactionId, amountCents, currency, successAt
}
```

## 5. 配置和密钥解析

- `disabled`：新支付返回 `PAYMENT_DISABLED`。
- `test`：必须同时满足 flag=true 和显式 mode=test；生产部署检查拒绝 test。
- `production`：必须满足 flag、全部生产字段和 `public_key` 验签模式。
- `*_REF` 只交给 `secretResolver.resolve(ref)`；测试注入内存 resolver，生产安全来源由 T13 配置。
- 回调/查单不受“发起新支付”flag 影响；配置缺失时报警并返回不可处理，不确认或丢弃事实。

## 6. 标识和数据模型

- `attemptId` 由服务端生成；客户端 requestId 只参与幂等。
- `outTradeNo` 是稳定、合法长度的字母数字串，由订单 ID 和 attempt 序号/摘要确定。
- 一张订单同时最多一个 active/unknown attempt。明确失败或关闭后才可创建下一尝试。
- `transactionId` 只有通过签名和业务字段核对后保存；日志只显示摘要。

`payment_attempts` 兼容保留旧字段并增加：`requestId`、`outTradeNo`、`currency`、`providerState`、`transactionId`、各状态时间、`errorCode`、`version`。状态为 `CREATING -> PREPAY_READY -> CONFIRMED`；等待态保留 `PREPAY_READY`，明确关闭/失败可到 `FAILED`，`CONFIRMED` 不可逆。

索引至少包括唯一 `(orderId, attemptId)`、唯一 `outTradeNo`、owner/order/created 查询，以及补偿扫描 `(status, updatedAt, _id)`。

## 7. 服务端流程

### 7.1 创建支付

1. 从 WX context 取得 OPENID，校验 orderId/requestId。
2. 读取本人订单，校验 `PENDING_PAY`、未过期和整数分金额。
3. 事务复用同 requestId，或在无 active unknown attempt 时创建 `CREATING`。
4. 事务外调用 adapter，随后条件更新为 `PREPAY_READY`。
5. 并发重试读取已提交结果。外呼超时保留可查单尝试，不立即创建并行单。

### 7.2 主动查询

客户端入口校验订单所有权；内部补偿入口使用受保护能力。adapter 查询并验签，字段核对后：SUCCESS 进入 converge，等待返回 `PAYMENT_PENDING`，明确失败只更新 attempt。

### 7.3 支付通知

1. 读取原始 body 和大小写不敏感的微信支付头。
2. 以官方四段格式验签，公钥 ID 不匹配即拒绝。
3. AES-256-GCM 解密 resource 并校验结构。
4. 由 outTradeNo 找 attempt/order，核对 AppID、mchid、CNY、金额和订单映射。
5. SUCCESS 进入 converge；重复成功返回幂等成功。非成功事件不倒退确认事实。
6. 返回稳定 HTTP 响应，内部异常不泄露堆栈。

### 7.4 成功收敛事务

事务读取最新 attempt/order/必要商品行，再核对金额和 transactionId。相同 transaction 已确认则 replay；冲突交易号或不兼容订单状态写安全/人工审查并停止。首次合法确认写 attempt=CONFIRMED、order=PAID、支付事实、时间、历史、版本、销量和 outbox/通知。所有副作用使用稳定 eventId/唯一索引。

## 8. 客户端状态机

```text
idle -> creating -> invoking -> confirming -> confirmed
          |           |            |
          v           v            v
        failed     cancelled      pending（刷新/重查）
```

- 结算创建订单后发起支付；取消或未知仍进入订单详情，避免丢失订单。
- 订单详情仅在服务端允许时显示“立即支付”，复用同一 service。
- `wx.requestPayment.success` 只进入 confirming。
- 用户取消显示“已取消支付”；其他失败先查询，覆盖“客户端失败但服务端成功”。
- 查询超时显示“支付结果确认中，请稍后刷新”，不误报失败或诱导重复下单。

## 9. 安全与观测

- Node `crypto` 按原始字节验签；禁止 JSON 重序列化后验签。
- 微信 API 响应必须先验签再信任 body。
- 限制回调 body 大小、字段长度、时间戳偏差和 HTTP 超时。
- 安全事件：签名无效、解密失败、身份不符、金额不符、交易冲突。
- 指标：预支付成功率/耗时、查询状态、回调验签失败、unknown 积压、replay 和人工冲突。
- 禁止记录密钥、Authorization、完整回调/响应、OPENID、地址或完整 transactionId。

## 10. 测试设计

- 单元：配置缺项/ref 失败/无降级；请求/小程序签名、响应/回调验签、AES-GCM 正反例；状态规范化和标识规则。
- 集成：预支付重放/并发/外呼超时；成功/失败/等待；重复/乱序/丢通知；回调与查询竞态；全部身份/金额/签名篡改矩阵；flag 关闭但在途收敛。
- 页面：requestPayment success/fail/cancel/timeout，断言页面从不提交 PAID；慢回包与重复点击。
- E2E：test adapter 完成预支付→调起→回调或查单→订单 PAID。真实生产 E2E 留给 T13。

## 11. 迁移与发布

1. 部署加法 schema/索引与兼容读。
2. 部署服务端，默认 flag=false/mode=disabled。
3. 部署页面，关闭时展示不可用且不调用支付。
4. test 环境显式开 flag，运行异常矩阵和 E2E。
5. T13 注入安全引用、绑定 HTTPS 通知并小额验收后才切 production。

回滚只关闭新支付；通知和查询持续收敛，已确认财务事实不可逆。

## 12. 关键决策

- 客户端只提交支付意图；通知与查询共用字段核对和事务收敛函数。
- production 只实现微信支付公钥验签，不静默降级。
- 一单只有一个未知/活跃尝试，降低重复扣款风险。
- 公网回调部署绑定属于 T13；T02 完成纯处理器与部署合同。
- 未确认的客户端结果统一视为 pending，不误报成功或失败。

## 13. 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| CloudBase HTTP 事件形态/域名未定 | 核心 handler 只依赖 headers/rawBody，T13 添加薄绑定层 |
| 外呼超时但微信已创建单 | 固定 outTradeNo，保留 unknown 并先查单 |
| 回调/查询竞态重复副作用 | 事务、稳定 eventId、唯一索引、confirmed 不可逆 |
| 历史测试记录不完整 | 加法兼容，标为 test/legacy-test，不伪造 production |
| 真实密钥暂不可用 | 注入 resolver，以测试专用材料覆盖 crypto，production 关闭 |
