# Cloud Function Error Handling

## 响应合同

现有云函数统一返回可序列化对象：

```js
{ success: true, data: value }
{ success: false, errMsg: '面向用户的中文说明' }
```

页面先判断 `res.result` 是否存在，再判断 `success`。网络失败走 `fail` 回调，业务失败读取 `errMsg`。

## 边界处理

- `exports.main` 使用顶层 `try/catch`，记录内部错误并返回稳定响应。
- 参数错误、资源不存在、库存不足等预期失败直接返回 `success: false`，不依赖抛异常控制流程。
- 事务异常必须回滚后继续抛出，由入口统一处理；参考 `manageScores/redeemScoreItem`。
- 不向客户端返回堆栈、数据库结构、openid 或 SDK 原始错误对象。
- 多步骤写入中不能吞掉中间失败后继续返回成功。

## 页面呈现

- 用户可修复的问题显示具体说明，例如“积分不足”“商品已下架”。
- 网络或未知异常使用稳定兜底文案，并允许重试。
- 异步按钮在成功和失败两条路径都恢复 `loading`，防止永久禁用。

## 禁止模式

- 不用空 `catch`。
- 不把 `err.message` 原样暴露给用户作为唯一错误文案；现有写法是兼容状态，新增代码应映射为业务错误。
- 不用 `console.error` 替代用户反馈或事务回滚。
