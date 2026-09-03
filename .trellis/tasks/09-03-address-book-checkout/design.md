# 技术设计：收货地址与结算选择

## 边界

- 新增 `addressService` 云函数，负责地址簿的所有读写与归属校验。
- 新增小程序地址服务、地址列表页和地址编辑页；地址列表页同时承担结算选择模式。
- 扩展结算页和 `orderService`，支持“保存地址 ID”与“临时地址”两种输入。
- 不改变既有配送报价、时间段、支付和订单状态机。

## 数据模型

`addresses` 保留 `_openid`、收货人、手机号、行政区、街道、详细地址、坐标、默认标记、版本和时间字段。复合索引继续使用：

`_openid ASC, isDefault DESC, updatedAt DESC, _id DESC`

第一条地址自动默认；默认切换与删除默认地址在事务内完成。写操作携带 `expectedVersion`，更新时同时匹配 `_id + _openid + version`。

## 云函数契约

`addressService` 接受 `action`：

- `list`：返回当前用户地址列表，按默认和更新时间排序。
- `get`：按 ID 返回当前用户地址。
- `create`：校验字段、检查上限并创建地址。
- `update`：按版本更新；需要时在事务内切换默认地址。
- `remove`：按版本删除；删除默认地址后事务内补选默认地址。
- `setDefault`：按版本将目标地址设为唯一默认地址。

响应统一为 `{ success, data?, code?, errMsg? }`。稳定错误码至少包括参数错误、地址不存在、版本冲突、数量超限和内部错误。

## 页面与状态流

地址列表页普通模式提供管理操作；`mode=select` 时点击地址通过页面通信返回结算页。编辑页支持手填和用户主动调用 `wx.chooseAddress` 预填。

结算页状态包含：

- `addressSource=saved`：保存 `selectedAddressId` 和用于展示的地址 DTO；提交订单时发送 `addressId`。
- `addressSource=temporary`：沿用手工表单；提交订单时发送 `address`。

任何地址变化都使已有配送报价失效并触发重新报价。页面返回时刷新地址簿数据，客户端缓存仅用于展示，不作为服务端下单依据。

## 订单快照

`orderService.createOrder` 在服务端处理地址：

- 有 `addressId`：按 `_id + OPENID` 获取最新地址并映射为 `AddressSnapshot`。
- 无 `addressId`：校验临时地址并映射为相同快照结构。

快照随订单一次性写入，之后不引用地址簿记录。报价仍可使用客户端传入的展示地址，但最终创建订单必须重新验证并固化地址。

## 安全与兼容

- OPENID 只从 `cloud.getWXContext()` 取得。
- 不记录完整事件、地址、手机号或身份信息。
- 旧客户端继续提交临时 `address` 时仍可下单。
- 若需回滚，可隐藏地址簿入口并恢复结算页仅临时手填；已有地址数据和订单快照保留。
