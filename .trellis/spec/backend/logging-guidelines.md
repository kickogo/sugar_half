# Cloud Logging Guidelines

## 格式

沿用项目现有前缀，便于云端检索：

```js
console.error('[云函数] [quickOrder] 失败:', safeError);
console.warn('[quickOrder] 商品已下架:', goodsId);
```

- 第一段标明运行层，第二段标明云函数或页面。
- `error` 用于需要排查的失败，`warn` 用于可恢复异常，普通成功流程不大量打印。
- 一次请求尽量携带不含隐私的 requestId，方便串联日志。

## 敏感信息

- 禁止记录完整 event；现有 `syncCart`、`quickOrder`、`manageScores` 的 `JSON.stringify(event)` 可能包含地址、商品备注或身份信息，属于待清理技术债。
- 不记录 openid、手机号、详细地址、支付参数、完整用户对象。
- 只记录定位问题所需的文档 ID、数量、状态和错误分类，必要时脱敏。

## 可观测性

关键流程至少记录：函数名、阶段、结果类别、耗时。订单和积分流程记录业务 ID，但不得记录支付密钥或个人信息。
