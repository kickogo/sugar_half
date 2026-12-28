# Backend Quality Guidelines

## 当前基线

运行 `npm run test:all` 检查页面和云函数测试，运行 `npm run check:cloudfunctions` 检查旧版云函数依赖。运行 `npm run check:pg` 离线核对 PostgreSQL 适配层、独立函数包和 SQL 定义。

## 修改云函数的最低检查

1. 身份来自微信上下文，用户资源查询包含 `_openid`。
2. 数量为有限正整数，字符串有长度上限，对象结构经过校验。
3. 商品状态、规格、价格和库存均从数据库重算。
4. 多写操作说明事务、幂等或补偿策略。
5. 成功、业务失败、SDK 异常均有稳定响应。
6. 日志不含个人信息或完整请求体。

语法检查：

```powershell
Get-ChildItem cloudfunctions -Recurse -Filter *.js |
  Where-Object { $_.FullName -notlike '*\\node_modules\\*' } |
  ForEach-Object { node --check $_.FullName }
```

## 应补的自动化测试

优先为纯函数和云函数 handler 增加 Node 测试，覆盖：

- 负数、零、浮点、超大数量
- 越权更新其他用户购物车
- 篡改价格、非法规格、下架商品
- 重复提交订单
- 积分不足、并发兑换、库存竞争
- 事务中途失败后的回滚

安全关键修复没有回归测试时，不视为完成。

## Proportional Verification

- Default to the smallest targeted test set that covers the changed behavior and its immediate contract boundaries.
- Add syntax, JSON, schema/manifest, or dependency checks only when the touched files make them relevant.
- Run the full repository suite for cross-layer/high-risk changes, release quality gates, or when explicitly requested; do not repeatedly rerun it after documentation-only changes.
- If an independent quality check already ran the applicable full suite against the final code, reuse that evidence unless later code changes invalidate it.
