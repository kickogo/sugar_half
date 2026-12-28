# Component Guidelines

## 何时抽组件

满足任一条件时创建 `miniprogram/components/` 组件：

- 两个页面共享相同结构和交互。
- 一段 WXML/WXSS 有独立状态、明确输入输出或需要单独测试。
- 页面文件已难以维护，且该区域可形成稳定边界。

组件放在 components/ 下，每个目录包含同名的 JS、JSON、WXML、WXSS 文件。

## 输入输出

- 组件输入使用 `properties`，只接受展示所需的最小字段。
- 组件内部状态使用 `data`；业务源数据由页面或云端拥有。
- 用户操作通过 `triggerEvent` 向父页面表达意图，不直接修改父页面数据。
- 事件名描述业务意图，如 `confirm`、`remove`，避免 `click1`。

## WXML 与图片

- 列表始终提供稳定 `wx:key`。
- 条件块明确 loading、empty、error、content 状态。
- `<image>` 必须声明合适的 `mode`：商品图通常 `aspectFill`，需要完整比例的海报使用 `widthFix`。
- 点击区域优先使用 `button` 或具备明确可点击样式的容器，并提供按压反馈。
- 弹窗打开时处理遮罩点击、滚动穿透和关闭路径。

## 规格选项

点单、购物车和商品详情通过 `<include src="../../templates/spec-options.wxml" />` 共用无状态的选项展示。各页面负责提供 `specSections`、`specOptions`、`selectedSpec`，处理 `onSpecOptionTap` 并校验金额。离线构建仅展开 `miniprogram/templates/` 内直接引用的静态片段。

## 样式

页面根节点使用 `shop-page`，通过 `app.wxss` 的 `--shop-*` 变量共用颜色、分隔线与圆角。商家页面增加 `ops-page`，表单优先使用 `ops-card`、`ops-input`、`ops-primary` 和 `ops-secondary`。布局单位以 `rpx` 为主，底部固定区域必须考虑 `env(safe-area-inset-bottom)`。
