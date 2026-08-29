# 积分商城商品同步

`scores_store_data.json` 是六款积分券的仓库目录，使用固定 ID `scores_001` 至 `scores_006`。积分商城页面仍通过 `benefitService.listStore` 读取云数据库，兑换时仍由云端事务校验积分、库存和上架状态。

生产环境同步遵循“只创建缺失记录”：

1. 查询 `scores_store` 中上述六个 `_id`。
2. 使用 `scoresStoreSeed.buildScoresStoreSeedPlan(existingItems)` 生成 `create` 列表。
3. 仅创建 `create` 中的记录，并在创建时补充当前的 `createdAt`、`updatedAt`。
4. 不更新 `unchangedIds` 对应的记录，避免覆盖线上 `stock`、`redeemCount` 和人工上下架状态。

重复执行相同步骤时，六条记录均已存在，`create` 将为空。不要在已有生产集合上直接全量覆盖导入该 JSON。
