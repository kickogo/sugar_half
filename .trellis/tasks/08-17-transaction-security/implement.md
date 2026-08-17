# Implementation Plan

## Preparation

- [ ] 确认工作分支基线，不自动覆盖远端分叉。
- [ ] 建立 Node 测试脚手架与 CloudBase adapter/mock。
- [ ] 固化当前 goods/cart/orders/scores fixture。

## Product Identity

- [ ] 新增/扩展商品列表云函数，返回真实 goodsId 和 specConfig。
- [ ] 商品页从云端加载商品并处理 loading/empty/error。
- [ ] 证明加入购物车不再使用数字 1…8。

## Security Changes

- [ ] 提取数量、goodsId、规格、requestId 验证纯函数。
- [ ] 收紧 manageScores 身份和允许动作。
- [ ] 收紧 syncCart 所有权并服务端生成可信快照。
- [ ] quickOrder 从当前用户购物车/商品重算，增加 requestId 幂等。
- [ ] 为多步骤订单写入建立事务或补偿策略。
- [ ] 移除含完整 event 的敏感日志。

## Tests

- [ ] 普通用户无法 add/deduct 或指定其他 openid。
- [ ] 猜测其他购物车 ID 无法 update/remove。
- [ ] 数量 0、负数、浮点、NaN/Infinity、超限均失败。
- [ ] 非法/下架商品和非法规格失败。
- [ ] 客户端价格篡改不影响订单。
- [ ] 相同 requestId 并发/重试只创建一个订单。
- [ ] 中途失败回滚或补偿，不留下半完成订单。
- [ ] 旧 cart/spec 兼容读取路径有回归。

## Gates

- [ ] Node tests 全部通过。
- [ ] 所有项目 JSON 可解析，业务 JS `node --check` 通过。
- [ ] 微信开发者工具编译通过。
- [ ] 独立 trellis-check 无未解决 P0/P1 finding。
