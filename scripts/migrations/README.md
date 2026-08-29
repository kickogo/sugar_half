# Foundation v1 migration

`foundation-v1.js` is adapter-based and defaults to `dry-run`. It does not create a CloudBase client and therefore cannot connect to a production database by itself.

- Run each collection (`orders`, `users`, `scores_store`) with `mode: 'dry-run'` first.
- Persisting through an injected adapter requires both `mode: 'apply'` and `confirmApply: true`.
- Store `nextCursor` after every page and resume with the same collection and cursor secret.
- Reports contain resource IDs and reason codes only. Rows with unsafe money, unknown voucher IDs, untrusted legacy `isAdmin`, or missing refund history stay conflicted/manual; the tool never guesses.
- Before a future production adapter is approved, export backups and run the unique-index conflict preflight documented in `config/foundation.indexes.json`.
