# 微信小程序 PostgreSQL 适配层

2026-12-28 从上海环境 `to-sweet-lmz01-d3g25b224a33bd198` 只读取得 14 个 `mp_` 函数的部署源码，并从 PostgreSQL 系统目录取得 3 个函数定义。公共业务源码沿用仓库 `b1086da` 的 [cloudfunctions](../../cloudfunctions/)。旧版函数目录和微信工程的上传目录均未切换。

## 本地复核

在仓库根目录使用 Node.js 22。下面的命令不访问云端、不安装依赖、不执行 SQL。

| 命令 | 结果 |
| --- | --- |
| `npm run check:pg` | 校验 14 个独立目录中预期的 118 份 JS 和 package.json、模块依赖和 3 份 SQL |
| `npm run build:pg` | 先校验，再生成新的 `backend/postgres/build/mp-*/mp_函数名/`。构建目录由 Git 忽略 |
| `node --test test/postgres-baseline.test.js` | 模拟微信上下文和 RPC，覆盖入口加载、文件范围、表名、交易预览与回滚 |
| `npm run test:all` | 运行全项目测试，包含以上适配层测试 |

## 源码如何组成

- [adapter](./adapter/) 存放共用实现。`mini-cloud.js` 定义环境、AppID、函数和存储桶。`mini-sdk.js` 注入微信 SDK 与允许使用的集合。`mini-runtime.js` 核对身份和文件。`mini-pg.js` 把文档读写转换为 RPC 请求。
- [构建脚本](../../scripts/build-postgres-functions.js) 按[清单](./baseline.json)逐文件取材。13 个入口沿用旧源码，构建时改用本地适配器，并增加 `cloud.protect`。其他相同业务模块复用原文件，包含订单下的支付、退款和员工模块。
- [overrides](./overrides/) 保存部署包中特有的文件。同路径文件优先于公共实现。账号资料只允许取头像临时地址，公示服务只允许取内容临时地址，其他 12 个函数不允许取临时地址。三类入口共用同一份 24 个集合的许可范围。
- [账号核心](./overrides/accountService/core.js) 忽略平台附带的 `userInfo`。[商品管理](./overrides/catalogAdminService/core.js) 校验完整存储桶及商品图片路径。[商品详情](./overrides/getGoodsDetail/index.js) 允许平台附带的 `userInfo` 和 `tcbContext`。
- [sql](./sql/) 保存 `sugar_half.field_expr`、`sugar_half.predicate` 和 `public.sugar_half_rpc_v1` 的定义快照。仅用于源码对照，不纳入自动迁移。建表、授权、行级策略和运行时凭据不包含在快照中，不能直接在生产库执行。

## 来源与边界

各部署包下载后在内存中按 CloudBase 返回的 SHA-256 校验。清单中的 `archiveSha256` 对应原始部署包。文件摘要针对 UTF-8 源码，换行统一为 LF，商品详情入口另去掉一处行尾的三个空格。SQL 使用系统目录返回的定义并补语句终止符。清单用于发现偏差，源码改动后应先逐项核对差异，不自动刷新摘要。

线上运行时为 Nodejs20.19，各函数的 `wx-server-sdk` 固定为 `5.0.1-beta.2`。本地重建范围仅含第一方源码和依赖声明。原始压缩包、第三方依赖目录、临时下载地址、密钥、业务数据和 H5 的 `adminAccount` 均未导入。RPC 运行时读取 `MP_RPC_ENABLED`、`MP_RPC_SECRET` 和 `MP_RPC_PUBLISHABLE_KEY`，离线测试使用本地替身。

已验证源码一致性和本地模拟行为。实际微信授权、云端配置、数据库策略和并发事务仍需在隔离环境验证。详见[后端对照表](../../docs/后端映射.md)。
