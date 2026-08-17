# Page Lifecycle Guidelines

本项目是原生微信小程序，没有 React hooks。本文件约束 `Page({})` 生命周期。

## 生命周期职责

- `onLoad`：解析一次性路由参数、初始化静态派生数据。
- `onShow`：刷新可能被其他页面改变的数据；购物车和积分页已采用该模式。
- `onHide` / `onUnload`：清理定时器、监听器和未完成的本地任务。
- 不在 `onLoad` 和 `onShow` 无条件重复发起相同请求。

## 事件处理

- WXML handler 使用 `on<Intent>` 命名，如 `onConfirmAddToCart`、`onCategoryTap`。
- 从 `e.currentTarget.dataset` 读取模板声明的数据；输入值来自 `e.detail.value`。
- 事件入口先校验对象是否存在，再更新 loading，最后调用云函数。
- 快速连续点击需要按钮禁用、节流或幂等保护。

## 异步更新

- 只通过 `this.setData` 更新渲染状态。
- 成功和失败路径都恢复 loading。
- 页面卸载后避免继续对失效页面调用 `setData`。
- 并发请求需要请求序号或取消策略，避免旧响应覆盖新筛选结果。
