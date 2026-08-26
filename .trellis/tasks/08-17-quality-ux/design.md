# 设计说明

## 架构与边界

云函数负责鉴权、参数校验、错误 code、分页游标、事务与结构化脱敏日志；小程序页面负责状态机、重试、防重复触底和文案映射。优先复用既有 `getGoodsList`、`orderService`、`benefitService`。

## 数据流与契约

列表请求返回 `{ data: { items, nextCursor, hasMore }, requestId }`；失败返回稳定 `code` 和安全 `message`。客户端保存 cursor，reset 时清空列表，append 时追加并按 `_id` 去重。日志记录 action、requestIdHash、durationMs、errorCode，不记录原始 event。

## 兼容迁移

保持既有 action 与数据库字段兼容；新增索引先部署再发布代码。旧客户端可忽略新增字段。回滚只回退页面/函数版本，不删除历史积分、订单或权益记录。

## 关键取舍

采用 cursor 避免新增记录造成翻页漂移；采用稳定错误 code 而非直接展示异常；视觉只做 token/行为一致性，降低回归面。

## 运维与回滚

发布前执行 `npm test`、JS 语法检查、JSON 解析和 `git diff --check`；部署后抽查日志脱敏、分页索引和真机弱网。失败时回滚云函数/小程序版本，保留数据并按 requestId 哈希查日志。
