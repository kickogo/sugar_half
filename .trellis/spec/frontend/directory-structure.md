# Mini Program Directory Structure

## 页面

每个页面固定使用同名四件套：

```text
miniprogram/pages/<page>/
├── <page>.js    # 状态、生命周期、事件
├── <page>.json  # 页面组件和窗口配置
├── <page>.wxml  # 结构和数据绑定
└── <page>.wxss  # 页面样式
```

页面必须注册在 `miniprogram/app.json`。底栏顺序为 `index`、`goods`、`member-code`、`cart`、`my`。进入这些页面使用无查询参数的 `wx.switchTab`。「我的」内的订单中心 `orders` 和积分商城 `scores` 使用 `wx.navigateTo` 以便返回来源页。

从积分页打开规则或优惠码页时，使用 `pages/scores/navigation.js`。子页通过 EventChannel 告知原页切换到商城或我的券，然后返回一层。原页在 `onShow` 刷新对应数据。从「我的」直接打开优惠码页时，保留独立跳转。反复往返不得耗尽页面栈，见 `test/club-benefits.test.js`。

## 组件与资源

- 可复用组件位于 `miniprogram/components/<component>/`，同样使用 JS/JSON/WXML/WXSS 四件套。
- 静态资源按用途放入 `miniprogram/image/icon`、`brand`、`banners`、`goods`、`points_mall`。
- UI 参考图位于仓库根目录 `docs/design/`，只作为视觉基准，不在运行时加载。
- 全局 token、reset、通用交互态放在 `miniprogram/app.wxss`；页面专属样式留在页面 WXSS。

## 新功能边界

- 独立用户流程使用新页面。单页专属的格式化与分页逻辑可以拆入同目录模块。
- 同一结构在两个以上页面重复时评估抽成组件。
- 数据访问通过明确的页面方法或服务封装完成，不在 WXML 表达式中实现业务规则。
- 路径使用以 `/` 开头的小程序绝对路径，如 `/pages/cart/cart`、`/image/goods/商品_01.jpg`。

## 云调用与图片兼容

- `app.js` 从 `services/cloud.js` 读取环境。页面通过业务服务发起调用，服务传入逻辑名，由 `callCloud` 添加一次 `mp_` 前缀。新增函数时同步更新白名单和 `test/cloud-client.test.js`。
- 保留业务层的错误与请求 ID 处理。云调用失败时禁止自动切旧环境或重放写入。
- 原图在 `docs/design/originals/`。展示历史商品图片时用 `utils/product-image.wxs` 映射已迁移的本地路径，保留线上 URL 和原始业务字段。
