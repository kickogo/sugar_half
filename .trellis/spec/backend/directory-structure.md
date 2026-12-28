# Cloud Function Directory Structure

## 当前结构

本地 `cloudfunctions/` 有 16 个旧版入口及 `_shared/` 辅助库。当前小程序使用其中 14 个逻辑名。云端入口包含 [PostgreSQL 适配层](../../../backend/postgres/README.md)。改动共享业务文件后运行 `npm run check:pg` 核对偏差，禁止直接上传旧函数覆盖线上部署。详见[后端对照表](../../../docs/后端映射.md)。

- `orderService` 负责下单，`benefitService` 负责积分兑换。保留 `quickOrder` 与 `manageScores` 供旧版兼容和测试。
- 本地每个函数的入口为 `index.js`，依赖声明在同一目录的 `package.json`。

## 新增云函数

- 逻辑名使用 lowerCamelCase。客户端业务服务通过 `miniprogram/services/cloud.js` 统一添加 `mp_` 前缀。
- `index.js` 只负责：解析事件、获取微信上下文、校验、调用领域步骤、构造统一响应。
- 集合读写留在云函数端；页面不得直接承担订单、积分或权限敏感写入。
- 单函数内的复杂步骤提取为命名函数，例如 `recalculatePrice`、`createOrder`，避免在 `exports.main` 堆积流程。
- 当前没有共享 npm 包；创建跨函数公共代码前先确认微信云函数部署是否会正确包含它，不能假设兄弟目录可直接 require。

## 配置和数据契约

- `config/*.interface.ts` 是开发期字段参考。
- `config/*.schema.json` 与 `*_data.json` 用于云数据库结构和种子数据。
- 修改集合字段时同步更新接口、schema、示例数据和 `config/数据库结构说明.md`。
- 环境 ID 在 `miniprogram/services/cloud.js` 定义，由 `miniprogram/app.js` 初始化，业务页面不得重复硬编码。

## 旧版文档数据库函数的部署依赖

以下步骤仅适用于旧版独立部署包。当前环境的 PostgreSQL 适配层需单独核实。

- 每个云函数的运行依赖必须声明在该函数目录的 `package.json` 中；部署时选择“上传并部署：云端安装依赖”，确保 `wx-server-sdk` 等依赖在云端安装。
- `cloud.callFunction` 返回 `-504002` 且日志含 `Cannot find module 'wx-server-sdk'` 时，属于函数启动前的部署依赖问题。重新上传对应云函数并安装依赖，不得在页面端把该错误吞掉或伪装为业务成功。
- 仓库没有要求所有云函数提交 lockfile；仅增加 lockfile 不能替代云端安装依赖。

## Scenario: CloudBase 运行时依赖部署

### 1. Scope / Trigger

- 触发条件：新增或修改使用 `wx-server-sdk` 的云函数，或者将函数部署到新的 CloudBase 环境。

### 2. Signatures

- 目录：`cloudfunctions/<functionName>/index.js`。
- 清单：`cloudfunctions/<functionName>/package.json` 必须在 `dependencies` 中声明 `wx-server-sdk`。
- 部署操作：微信开发者工具“上传并部署：云端安装依赖”。

### 3. Contracts

- 云函数不得 `require` 自身函数目录之外的本地模块；共用文件需复制或打包到函数目录内。
- `syncCart`、`getCartList`、`benefitService` 和 `getUserInfo` 都必须将完整函数目录上传，不能只上传 `index.js`。
- 页面必须把函数启动错误当作失败，不得伪造空列表、零积分或成功响应。

### 4. Validation & Error Matrix

| 条件 | 预期行为 |
| --- | --- |
| 云端未安装 `wx-server-sdk` | `cloud.callFunction` 返回 `-504002`，业务入口不会执行 |
| 本地模块不在函数目录内 | 部署契约测试失败，禁止发布 |
| 依赖声明完整但仅前端热重载 | 云端版本不变，必须重新部署函数 |

### 5. Good / Base / Bad Cases

- Good：上传完整函数目录并云端安装依赖，函数返回约定的业务响应。
- Base：业务集合为空时函数仍成功启动，并返回空数据契约。
- Bad：把 `-504002` 捕获后当作“购物车为空”或“积分为 0”。

### 6. Tests Required

- `test/cloudfunction-deployment-contracts.test.js` 校验 SDK 声明和本地 `require` 的打包边界。
- 发布前对变更函数运行 `node --check`，并解析其 `package.json`。
- 部署后冒烟测试必须同时验证写入函数和读取函数。

### 7. Wrong vs Correct

#### Wrong

```js
// 页面热重载后认为云函数也已更新，或吞掉 -504002。
return [];
```

#### Correct

```json
{
  "dependencies": {
    "wx-server-sdk": "~2.6.3"
  }
}
```

上传完整函数目录，选择云端安装依赖，并让启动失败保持可见。

## 避免

- 不在仓库提交 `cloudfunctions/*/node_modules/`；根 `.gitignore` 已排除。
- 不把用户 `openid`、价格、积分余额或资源所有权当作客户端可指定字段。
- 不在页面和云函数分别维护两套规格价格常量；价格最终解释权必须在云端。
