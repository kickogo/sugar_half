# Research: 微信地址选择与腾讯路线服务官方 API

- Query: 核对 `wx.chooseAddress` 的能力、返回字段、权限/拒绝行为，以及腾讯位置服务 WebService 地址解析和驾车路线距离接口的鉴权、关键输入输出与生产失败策略。
- Scope: mixed（官方外部文档 + 本项目只读代码/规范核对）
- Date: 2026-08-25

## Findings

### Files found

| Path | Description |
| --- | --- |
| `miniprogram/app.json` | 当前小程序全局配置；尚未声明 `requiredPrivateInfos: ["chooseAddress"]`。 |
| `miniprogram/pages/cart/cart.js` | 当前购物车结算入口，直接调用 `quickOrder`，且固定提交到店自提。 |
| `cloudfunctions/quickOrder/index.js` | 当前服务端下单入口，仅接受 `STORE_PICKUP`。 |
| `config/order.interface.ts` | 已定义配送类型以及姓名、电话、省市区和详细地址的数据形状。 |
| `.trellis/spec/backend/database-guidelines.md` | 规定下单数据由服务端裁决、金额用整数分、响应包络稳定、结算幂等。 |
| `.trellis/spec/backend/error-handling.md` | 云函数异常处理规范。 |
| `.trellis/spec/guides/cross-layer-thinking-guide.md` | 跨层数据流与错误路径检查指南。 |

### Existing code patterns

- `miniprogram/pages/cart/cart.js:479-497`：结算时只提交购物车 ID、幂等 `requestId` 和固定的 `STORE_PICKUP`，目前没有地址选择或运费试算步骤。
- `cloudfunctions/quickOrder/index.js:123-151`：服务端校验幂等键，并拒绝任何非 `STORE_PICKUP` 的履约方式；配送支持必须显式扩展，不能只改客户端。
- `cloudfunctions/quickOrder/index.js:154-158`：成功日志只记录订单 ID、商品数量和耗时，可沿用“不要记录姓名、电话、完整地址和 Key”的最小日志原则。
- `config/order.interface.ts:15-18,23-32`：已有 `Address` 与 `DELIVERY` 类型，但微信字段名需要在边界层映射，不能直接把原始返回对象当订单模型保存。
- `.trellis/spec/backend/database-guidelines.md:75-76,88-95`：客户端只表达意图，身份、价格和订单快照由服务端决定；配送距离和运费也应遵循同一原则。
- `.trellis/spec/backend/database-guidelines.md:107-111`：当前契约仍明确拒绝配送，并要求重试返回原订单、事务失败不留部分写入。

### 1. `wx.chooseAddress`

Official references:

- [微信小程序 `wx.chooseAddress` API](https://developers.weixin.qq.com/miniprogram/dev/api/open-api/address/wx.chooseAddress.html)
- [微信小程序全局配置 `requiredPrivateInfos`](https://developers.weixin.qq.com/miniprogram/dev/reference/configuration/app.html#requiredPrivateInfos)

Official capability and prerequisites:

- 基础库从 1.1.0 支持该 API；它打开微信原生的收货地址编辑/选择界面，用户完成选择后返回地址。
- 2022-07-14 之后发布的小程序必须在 `app.json.requiredPrivateInfos` 声明 `chooseAddress`，否则无法调用。
- 该能力只向确有地理位置相关场景的小程序开放。开发者需在小程序管理后台的“开发 > 开发管理 > 接口设置”自助申请/开通，平台审核时会核查使用场景。
- API 接收 `success`、`fail`、`complete` 回调，并支持 Promise 风格。

Official success fields (all documented as strings):

| Field | Meaning / mapping in this task |
| --- | --- |
| `userName` | 收货人姓名；映射为订单地址快照的 `name`。 |
| `telNumber` | 收货人手机号；映射为 `phone`。 |
| `postalCode` | 邮编；当前订单模型未定义，可不持久化，除非业务明确需要。 |
| `provinceName` | 省；映射为 `province`。 |
| `cityName` | 市；映射为 `city`。 |
| `countyName` | 区/县；映射为 `district`。 |
| `streetName` | 街道。 |
| `detailInfo` | 详细地址。 |
| `detailInfoNew` | 新版详细地址字段。边界层应定义与 `detailInfo` 的确定性优先/回退规则。 |
| `nationalCode` | 国家码。 |
| `errMsg` | 调用结果信息。 |

Permission, cancellation, and refusal behavior:

- 当前官方页面明确的是开发者侧的能力开通与 `requiredPrivateInfos` 声明，以及调用失败进入 `fail`、最终进入 `complete`；页面没有承诺可长期依赖的“用户取消/拒绝”精确 `errMsg` 字符串表。
- 因此客户端只应把 `success` 中通过本地完整性校验的地址视为已选择；任何 `fail`（包括用户关闭、拒绝或能力未开通等）都不得继续试算或下单，也不得保存半成品地址。
- 不应为该 API 自行增加文档未要求的 `wx.authorize({ scope: 'scope.address' })` 前置流程，也不应按某个经验性 `errMsg` 文本分支核心业务。用户取消/拒绝应作为可恢复交互：保留当前页面、允许重试，并提供手工填写地址的业务降级入口；能力未开通/未声明则应作为发布配置错误上报。

Design impact for this task:

- 在 `app.json` 增加 `requiredPrivateInfos: ["chooseAddress"]` 之前，必须先确认管理后台接口权限已通过；两者缺一不可。
- 原生返回值先复制到页面自有表单，允许用户补充/修正门牌号，再映射成受控 DTO。至少校验姓名、手机号、省市区、详细地址均为非空且长度受限。
- 地址是个人信息。前端只用于展示和提交，服务端只保存订单履约所需快照；日志、错误上报与上游调用诊断不得包含姓名、电话或完整地址。

### 2. 腾讯位置服务 WebService：地址解析

Official reference:

- [腾讯位置服务 WebService 地址解析（地址转坐标）](https://lbs.qq.com/service/webService/webServiceGuide/address/Geocoder)

Key request contract:

- HTTPS GET endpoint: `https://apis.map.qq.com/ws/geocoder/v1/`。
- 必填参数为腾讯位置服务开发者 `key` 和 `address`。官方建议地址包含城市并尽可能完整、具体；地址参数需要 URL 编码。
- 默认 `policy=0` 为标准地址解析，地址需包含城市；`policy=1` 是宽松模式，缺少城市时也可解析但精度可能下降。本任务已有省市区字段，生产计费应使用完整地址和标准策略，不应默认依赖宽松猜测。

Key response contract:

- 顶层 `status=0` 表示正常，其他值表示异常；同时返回 `message`，正常响应还提供 `request_id`。
- `result.location.lat/lng` 是 GCJ-02 坐标，后续路线接口仍按 `lat,lng` 顺序传入。
- `result.address_components` 返回省、市、区、街道、门牌号等结构化信息；可用于一致性检查，但不应静默覆盖用户确认的收货地址文本。
- `result.reliability` 范围 1-10，官方说明 7 及以上较准确；`result.level` 表示解析级别，官方说明一般 9 及以上可用、达到点级别。`title`、`similarity`、`deviation` 已标为废弃，不应建立新逻辑依赖。

Design impact for this task:

- 将 `provinceName + cityName + countyName + streetName + detailInfoNew/detailInfo` 规范化拼接后，仅在服务端调用地址解析。
- 对按距离收费的生产订单，建议把 `reliability >= 7` 且 `level >= 9` 作为保守的可计费门槛；这是依据官方精度解释作出的本项目策略，不是腾讯接口强制规则。低于门槛时提示用户补全/修正地址，不自动用模糊结果收费。
- 门店起点是固定经营地址，宜在部署配置中保存人工核验后的 GCJ-02 坐标；不要每次订单都重新解析门店文本地址。

### 3. 腾讯位置服务 WebService：驾车路线与距离

Official reference:

- [腾讯位置服务 WebService 路线规划（驾车/公交/步骑）](https://lbs.qq.com/service/webService/webServiceGuide/route/webServiceRoute)

Key request contract:

- 驾车 HTTPS GET endpoint: `https://apis.map.qq.com/ws/direction/v1/driving/`。
- 必填参数为 `key`、`from`、`to`；起终点格式均为 `纬度,经度`，即 `lat,lng`，不能颠倒。
- 服务会把起终点吸附到附近道路；官方说明附近最大 20 公里仍无道路时路线规划会失败。大范围目的地可通过 `to_poi` 改善入口选择，本任务的用户门牌地址通常以解析坐标为目的地。

Key response contract:

- 顶层仍以 `status=0` 表示正常，并返回 `message`、`request_id` 和 `result.routes[]`。
- 驾车候选路线的 `mode` 为 `DRIVING`，`distance` 单位是米，`duration` 单位是分钟。配送收费必须读取路线 `distance`，不能使用坐标直线距离冒充驾车距离。
- 生产实现应固定一个明确的路线策略，并确定性选择返回候选（例如该策略下第一条路线）；同时验证 `routes` 非空、`distance` 为有限且非负的数值，再执行“向上取整公里 × 300 分”和 30 公里范围判断。

### 4. WebService Key and authentication

Official references:

- [腾讯位置服务 WebService 签名校验方法](https://lbs.qq.com/service/webService/webServiceGuide/getSig)
- [腾讯位置服务 WebServiceAPI Key 配置常见问题](https://lbs.qq.com/faq/serverFaq/webServiceKey)

- 地址解析和路线规划均把 `key` 列为必填参数。Key 应在腾讯位置服务控制台“应用管理 > 我的应用”创建/配置，并启用 WebService API 产品。
- 官方提供授权 IP 来限制 Key 的服务端调用来源；未授权 IP 会被拒绝（官方示例状态码 112）。如果运行环境出口 IP 稳定，生产 Key 应配置授权 IP。
- 官方也提供 SN 签名校验：开启后生成必须保密的 Secret Key（SK），请求需携带 `sig`；GET 签名由请求路径、按参数名排序的原始参数和 SK 拼接后计算小写 MD5。签名时使用未编码原值，最终请求参数仍需 URL 编码，路径末尾斜杠必须与签名计算保持一致。
- 域名白名单针对浏览器 JSONP 调用，不等同于服务端秘密保护。本任务应从云函数/服务端调用，Key 和 SK 只放服务端环境/密钥配置，绝不能写入小程序包、仓库、订单或客户端响应。

### 5. Production failure strategy

The following is the recommended project policy derived from the official contracts and the existing server-authoritative checkout spec:

| Failure | Required behavior |
| --- | --- |
| `chooseAddress` 未开通、未在 `requiredPrivateInfos` 声明 | 禁用微信地址簿导入并作为配置错误监控；手工填写配送地址和到店自提仍可使用，不调用未获权限的 API。 |
| 用户取消/拒绝/关闭地址选择，或地址字段不完整 | 保留结算页，不调用腾讯 API，不创建配送订单；允许重试或手工补全。 |
| 服务端缺少 Key/SK、签名失败、IP 未授权、配额/限流错误 | 配送试算失败关闭（fail closed），返回稳定可重试/配置类业务错误；不得回退到客户端估价。 |
| 网络超时、非 2xx、无效 JSON、腾讯 `status != 0` | 有界超时与有限重试；仍失败则不生成配送报价/订单。记录内部错误类别、耗时和上游 `request_id`（若有），不记录 Key 或完整地址。 |
| 地址解析无坐标、精度不足或行政区明显不一致 | 要求用户修正地址；不得继续路线计费。 |
| 路线 `routes` 为空、距离缺失/非法、无可达道路 | 明确提示暂时无法配送，不用直线距离或固定默认距离替代。 |
| 驾车距离超过 30 公里 | 返回不可配送；不要仅由客户端禁用按钮，服务端创建订单时必须再次校验。 |
| 试算后到正式下单 | 试算结果应有短有效期或绑定服务端签发的报价标识；`quickOrder` 创建配送订单时重新验证/消费可信报价，服务端计算并保存整数分运费快照。客户端传入的距离、单价、运费均不可信。 |
| 重试/并发下单 | 延续现有 `requestId` 幂等语义；上游超时后的重试不得产生第二张订单，也不得重复计费。 |

Recommended server-side boundary:

1. 客户端提交用户确认的地址 DTO，只表达配送意图。
2. 服务端规范化地址并调用地址解析，检查响应和精度。
3. 服务端用固定门店 GCJ-02 坐标到收货坐标调用驾车路线。
4. 服务端验证驾车米数，以整数运算得到计费公里和运费分值，执行 30 公里上限。
5. 服务端以稳定响应包络返回报价；正式下单在现有幂等事务中保存地址、坐标/路线诊断的必要最小字段、距离与运费快照。

## Related specs

- `.trellis/spec/backend/database-guidelines.md`：服务端权威、整数分、稳定错误包络、所有权检查和幂等事务。
- `.trellis/spec/backend/error-handling.md`：业务错误与系统错误映射，避免把原始异常直接暴露给用户。
- `.trellis/spec/frontend/quality-guidelines.md`：页面加载/失败/重试状态与用户反馈。
- `.trellis/spec/guides/cross-layer-thinking-guide.md`：配送 DTO、云函数响应、订单持久化和 UI 状态必须端到端一致。

## Caveats / Not Found

- 微信当前官方 `wx.chooseAddress` 页面未给出可依赖的用户取消/拒绝精确错误码或 `errMsg` 枚举；实现应只依赖 `success`/`fail` 语义，不绑定经验字符串。
- 腾讯官方文档给出了地址解析精度指标的解释，但没有为“配送计费”强制规定阈值；本文的 `reliability >= 7`、`level >= 9` 是需要产品/测试确认的保守策略。
- 腾讯路线可能返回多个候选；本任务需要在实现规格中固定路线策略和候选选择规则，否则同一地址的收费可能随参数选择变化。
- 当前仓库未发现腾讯位置服务 Key、服务端路线适配器或 `requiredPrivateInfos` 声明。研究未调用真实 API，因为没有被授权使用生产 Key，也没有通过真实请求验证配额、门店坐标或木渎周边路线结果。
- 官方页面于 2026-08-25 可访问并完成核对；腾讯文档是动态渲染页面，后续实现前仍应复查控制台产品权限、实时配额与最新状态码说明。
