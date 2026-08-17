# Mini Program Directory Structure

## 页面

每个页面固定使用同名四件套：

```text
miniprogram/pages/<page>/
├── <page>.js    # 状态、生命周期、事件、云函数调用
├── <page>.json  # 页面组件和窗口配置
├── <page>.wxml  # 结构和数据绑定
└── <page>.wxss  # 页面样式
```

页面必须注册在 `miniprogram/app.json`。现有五个 tab 页面为 `index`、`goods`、`scores`、`cart`、`my`。

## 组件与资源

- 可复用组件位于 `miniprogram/components/<component>/`，同样使用 JS/JSON/WXML/WXSS 四件套；现有例子为 `components/cloudTipModal`。
- 静态资源按用途放入 `miniprogram/image/icon`、`banners`、`goods`、`points_mall`、`deco`。
- UI 参考图位于仓库根目录 `ui_design_image/`，只作为视觉基准，不在运行时加载。
- 全局 token、reset、通用交互态放在 `miniprogram/app.wxss`；页面专属样式留在页面 WXSS。

## 新功能边界

- 独立用户流程使用新页面，不继续扩大 `cart.js` 这类已超过 400 行的页面。
- 同一结构在两个以上页面重复时评估抽成组件。
- 数据访问通过明确的页面方法或服务封装完成，不在 WXML 表达式中实现业务规则。
- 路径使用以 `/` 开头的小程序绝对路径，如 `/pages/cart/cart`、`/image/goods/商品_01.png`。
