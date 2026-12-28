# 本地数据迁移工具

## 商品数据

从仓库根目录运行以下命令，预览本地商品 JSON 中需要更新的条目。

```powershell
node scripts/migrations/migrate-goods.js config/goods_data.json
```

默认只读。仅在明确添加 `--apply` 时才会改写输入文件，操作前请备份。脚本不连接云端。字段规则见[商品目录说明](../../config/商品目录部署说明.md)。

## Foundation v1 migration

`foundation-v1.js` is adapter-based and defaults to `dry-run`. It does not create a CloudBase client and therefore cannot connect to a production database by itself.

- Run each collection (`orders`, `users`, `scores_store`) with `mode: 'dry-run'` first.
- Persisting through an injected adapter requires both `mode: 'apply'` and `confirmApply: true`.
- Store `nextCursor` after every page and resume with the same collection and cursor secret.
- Reports contain resource IDs and reason codes only. Rows with unsafe money, unknown voucher IDs, untrusted legacy `isAdmin`, or missing refund history stay conflicted/manual; the tool never guesses.
- Before a future production adapter is approved, export backups and run the unique-index conflict preflight documented in `config/foundation.indexes.json`.
