# Current Risk Evidence

## Identity and Authorization

- `cloudfunctions/manageScores/index.js:22` 使用 `event.openid || wxContext.OPENID`，客户端可覆盖身份。
- `cloudfunctions/manageScores/index.js:31-36` 的公共 action 路由暴露 `add` 和 `deduct`。
- `cloudfunctions/syncCart/index.js:29-30` 仅按 deleteId 删除。
- `cloudfunctions/syncCart/index.js:36-45` 仅按客户端 `_id` 更新，没有 `_openid` 所有权条件。

## Price and Order Integrity

- `miniprogram/pages/goods/goods.js:118-137` 在页面计算规格加价。
- `miniprogram/pages/goods/goods.js:147` 将本地数字 id 作为 goodsId。
- `cloudfunctions/quickOrder/index.js:66-101` 只按 `goods.price * quantity` 计价，没有校验规格加价或正整数数量。
- `cloudfunctions/quickOrder/index.js:108-147` 依次创建订单、更新销量、清购物车，没有统一事务或请求幂等键。
- `miniprogram/pages/cart/cart.js:474-482` 结算传入空地址。

## Product and UX Gaps

- `miniprogram/pages/index/index.js` 和 `miniprogram/pages/goods/goods.js` 维护独立静态商品数组，CloudBase `goods` 又是第三个来源。
- `miniprogram/pages/my/my.js:27-36` 除购物车外，多数入口只显示“开发中”。
- 仓库没有测试文件。

## Repository Baseline

- `toSweet_futrue` 与 `origin/toSweet_futrue` 均指向 `ddeef4e`，代码实际同步。
- ahead 2 / behind 1 来自 upstream 误设为 `origin/Tosweet`；后者指向旧 PR merge commit `5af667c`。
- 实施前应仅运行 `git branch --set-upstream-to=origin/toSweet_futrue toSweet_futrue`，无需 merge/rebase。
