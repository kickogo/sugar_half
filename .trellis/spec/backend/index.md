# CloudBase Backend Guidelines

Order fulfillment contracts are documented in [order-fulfillment.md](./order-fulfillment.md).
Points and benefits contracts are documented in [points-benefits.md](./points-benefits.md).
Observability and cursor pagination contracts are documented in [observability-and-pagination.md](./observability-and-pagination.md).
Public notices, business licenses, and admin publishing contracts are documented in [public-content-compliance.md](./public-content-compliance.md).
Address book ownership, versioning, delivery checkout, and immutable snapshot contracts are documented in [address-book-checkout.md](./address-book-checkout.md).
Profile editing, account settings, local-data clearing, and deactivation contracts are documented in [profile-account-settings.md](./profile-account-settings.md).
Product administration, catalog publication, images, specifications, and customer detail contracts are documented in [product-catalog-management.md](./product-catalog-management.md).
Store configuration, administrator invitations, revocation CAS, and protected operations-page contracts are documented in [operations-workbench-management.md](./operations-workbench-management.md).

本目录约束 `cloudfunctions/`、`config/` 以及小程序与云函数之间的数据边界。

| 文档 | 适用场景 |
| --- | --- |
| [Directory Structure](./directory-structure.md) | 新增或拆分云函数 |
| [Database Guidelines](./database-guidelines.md) | 读写 CloudBase 集合、事务、价格与权限 |
| [Error Handling](./error-handling.md) | 云函数返回值和异常处理 |
| [Logging Guidelines](./logging-guidelines.md) | 云端日志与敏感信息 |
| [Quality Guidelines](./quality-guidelines.md) | 后端审查与验证门禁 |

后端的首要原则：客户端提交的是“意图”，不是可信数据。身份、商品状态、规格价格、数量和资源归属必须在云函数内重新确认。
