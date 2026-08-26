# Implementation Plan

## Stage 0: Repository Baseline

- [ ] 将 `toSweet_futrue` 的 upstream 从 `origin/Tosweet` 修正为已同提交的 `origin/toSweet_futrue`；不执行 merge/rebase。
- [ ] 记录当前 CloudBase 环境、集合索引和云函数已部署版本。
- [ ] 建立最小 Node 测试脚手架，确保不依赖真实生产数据。

## Stage 1: Transaction Security (`08-17-transaction-security`)

- [ ] 移除 `manageScores` 的客户端 openid 覆盖和 C 端 add/deduct。
- [ ] 为 `syncCart` 增加所有权、数量与输入结构校验。
- [ ] 为 `quickOrder` 增加数量、商品状态、结构化规格、服务端价格校验。
- [ ] 引入 checkout requestId 和订单幂等约束。
- [ ] 补越权、非法数量、篡改价格、重复提交和失败回滚测试。

## Stage 2: Catalog and Pricing (`08-17-catalog-pricing`)

- [ ] 统一 goods/spec 数据合同和整数分金额。
- [ ] 首页与商品页改为云端数据投影和分页。
- [ ] 购物车保存可信快照，页面只展示云端返回价格。
- [ ] 建立旧数据兼容和迁移检查。

## Stage 3: Order Fulfillment (`08-17-order-fulfillment`)

- [ ] 增加地址/自提、订单确认和订单中心。
- [ ] 建立支付适配器、幂等回调和订单状态机。
- [ ] 增加订阅消息、取消和异常恢复。

## Stage 4: Points Benefits (`08-17-points-benefits`)

- [ ] 分离用户兑换与管理员积分调整。
- [ ] 新增兑换权益及核销状态。
- [ ] 完善积分/权益查询与并发事务测试。

## Stage 5: Quality and UX (`08-17-quality-ux`)

- [ ] 统一云调用封装、错误码、日志脱敏和 requestId。
- [ ] 增加分页、索引、图片优化和 loading/empty/error 状态。
- [ ] 统一品牌命名与视觉 token，清理无行为入口。
- [ ] 执行开发者工具、真机、弱网和安全区验收。

## Validation Commands

```powershell
# JavaScript syntax
Get-ChildItem miniprogram,cloudfunctions -Recurse -Filter *.js |
  Where-Object { $_.FullName -notlike '*\\node_modules\\*' } |
  ForEach-Object { node --check $_.FullName }

# Trellis context manifests
python ./.trellis/scripts/task.py validate 08-17-tosweet-optimization
```

具体 Node 测试命令由 Stage 1 建立测试脚手架后固化。

## Review Gates

- 每个子任务启动前具备自己的 PRD；复杂子任务补 design/implement。
- 任何生产数据迁移、支付上线或分支改写都需单独确认。
- 子任务必须经过独立实现检查和全范围回归后才能归档。
