# 技术设计

## 边界与数据流

客户端只提交商品 ID、数量、requestId 或核销意图。云函数从认证上下文获取 openid，读取当前积分商品，校验状态/库存/积分后在事务中更新余额、库存、流水、权益记录和幂等键。

## 数据契约

- `scores_store`: 商品、所需积分、库存、状态、有效期配置。
- `scores_log`: `_openid`、delta、balanceAfter、source、requestId、createdAt。
- `benefits`: 唯一权益码、owner、商品快照、status、expiresAt、redeemedAt、redeemedBy。
- `benefit_redemptions`: owner+requestId 唯一索引，保存原兑换结果。

## 失败与回滚

事务失败不留下余额、库存、流水或权益残片；核销使用条件更新防止重复使用。服务端日志只记录 requestId、用户哈希和错误码，不记录权益码全量。
