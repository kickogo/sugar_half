# Frontend State Management

## 状态所有权

项目使用原生 `Page.data` + `setData`，没有外部状态库。

- 页面瞬时状态：搜索词、当前分类、弹窗开关、选中项、loading。
- 云端源数据：商品、购物车、用户、积分、订单；需要时重新请求，不把页面缓存当事实来源。
- `App.globalData` 只存真正全局且稳定的配置，目前是 CloudBase `env`。
- 导航后可能变化的数据在 `onShow` 刷新，例如购物车与积分余额。

## 派生状态

- `filteredGoods`、`totalPrice`、`selectedCount` 通过单一方法重算，避免多处手工维护。
- 修改源数组后立即调用统一派生函数，例如购物车金额计算。
- 不在 WXML 中执行复杂过滤或价格规则。
- 价格页面展示可以即时预估，但提交时必须由云函数重算。

## 云函数调用状态

每个远程区域明确四态：loading、data、empty、error。失败时保留可重试入口，不静默展示旧数据为最新结果。

购物车写入采用乐观 UI 前必须提供失败回滚；否则先等待云端确认再更新本地状态。跨页面购物车角标应由一个共享刷新入口维护，避免各页面出现不同数量。

## Scenario: Catalog filtering and cursor state

### 1. Scope / Trigger

- Apply when a page changes catalog category/keyword, loads another cursor page, or renders homepage goods sections.

### 2. Signatures

- Page state owns `category`, `keyword`, `cursor`, `hasMore`, `loading`, `error`, and a monotonically increasing request version.
- A reset request replaces results; a load-more request appends results and advances only to the server-returned cursor.

### 3. Contracts

- Classification and search execute on the server. The page sends intent and renders the returned projection; it does not re-filter a static goods array.
- Changing category or keyword increments the request version, clears pagination state, and may supersede an in-flight request.
- A response mutates page data only when its captured version is still current. Reset requests may start while an obsolete load is pending.
- Load-more is ignored while the current version is loading or `hasMore === false`; merge by real goods ID as a defensive guard.
- Homepage hot/new sections come from `getRecommendGoods`; local hardcoded goods are not purchasable fallbacks.

### 4. Validation & Error Matrix

| Condition | Page behavior |
| --- | --- |
| Current-version first page succeeds with items | replace data and render content |
| Current-version first page succeeds empty | render empty state, not error |
| Current-version request fails | stop loading and expose retry |
| Obsolete request succeeds or fails | ignore its data/error/loading mutations |
| Load-more returns no next cursor | set `hasMore: false` |
| Goods exposes `specConfig: null` | render it but disable specification purchase entry |

### 5. Good/Base/Bad Cases

- Good: a user changes category during a slow request; the new request starts immediately and the old response is discarded.
- Base: scrolling appends a cursor page once and stops cleanly at the end.
- Bad: block a reset because `loading` is true, append results from another keyword, or show a static fallback as current catalog data.

### 6. Tests Required

- Assert category and keyword resets supersede an in-flight request and obsolete success/failure callbacks cannot overwrite state.
- Assert reset replaces, load-more appends, duplicate IDs do not duplicate cards, and an empty first page renders empty state.
- Assert loading/error flags settle for the current version and retry retains the active query.
- Verify category, search, rapid switching, touch-bottom pagination, malformed-spec display, and homepage sections in WeChat Developer Tools.

### 7. Wrong vs Correct

#### Wrong

```js
if (this.data.loading) return;
this.setData({ goods: STATIC_GOODS.filter(matchesKeyword) });
```

#### Correct

```js
const version = ++this._requestVersion;
const response = await fetchGoods({ category, keyword, cursor: null });
if (version !== this._requestVersion) return;
this.setData({ goods: response.items, cursor: response.nextCursor });
```

## 商品数据源

`goods` 集合是唯一商品源。首页海报只用于展示，点单页和蛋糕图鉴通过服务端分类、搜索和游标分页读取；页面不得维护可购买的静态商品或规格兜底，避免名称、价格、规格和图片漂移。

## Scenario: Protected operations pages

### 1. Scope / Trigger

- Apply to the operations workbench and every page reachable only by an administrator, including placeholder modules that do not yet perform writes.

### 2. Signatures

- `staffService.getCapabilities()` is the client capability source and succeeds only with `canUseStaffWorkbench: true` and `role: 'admin'`.
- A protected page owns `capabilityState`, `capabilityError`, `authorized`, an active flag, and a monotonically increasing capability sequence.

### 3. Contracts

- Entry visibility is only a convenience; every protected page revalidates capability on direct load and on later `onShow` events.
- `onHide`, `onUnload`, access revocation, and a newer capability request invalidate older responses and clear protected page state.
- A stale success or failure cannot restore authorization, content, or sensitive fulfillment data after the page becomes inactive.
- Authorization failure exits to the previous page, with `/pages/my/my` as the safe tab fallback. A transient failure renders an error and retry action without granting access.
- Placeholder modules may describe their future purpose, but must not issue business write requests until their server-authoritative contracts are implemented.

### 4. Validation & Error Matrix

| Condition | Page behavior |
| --- | --- |
| Unique current administrator capability | render protected content |
| Customer, legacy `staff`, missing/duplicate role, or revoked administrator | clear protected state, show a safe message, and exit |
| Capability transport failure | remain unauthorized and expose retry |
| Older request resolves after hide, unload, or a newer request | ignore the response |
| Direct route access without a valid capability | never render protected content |

### 5. Good / Base / Bad Cases

- Good: an administrator returns from another page, capability is revalidated, and a revoked role causes immediate cleanup and exit.
- Base: a current administrator opens a placeholder module and sees its read-only construction state.
- Bad: rely only on the hidden profile entry, cache authorization for the page lifetime, or let an obsolete response repopulate protected state.

### 6. Tests Required

- Assert direct access, first load, later `onShow`, retry, hide, unload, revocation, safe exit, and stale success/failure isolation.
- Assert ordinary users and legacy `staff` never receive the entry or render protected module content.
- Assert placeholder modules make no business write calls and their back path works.
- Verify administrator visibility, ordinary-user invisibility, direct-route rejection, revocation, and return paths in WeChat Developer Tools before release.

### 7. Wrong vs Correct

#### Wrong

```js
onLoad() {
  this.setData({ authorized: true });
}
```

#### Correct

```js
const sequence = ++this._capabilitySequence;
const capability = await staffService.getCapabilities();
if (!this._pageActive || sequence !== this._capabilitySequence) return;
if (capability.role !== 'admin' || !capability.canUseStaffWorkbench) {
  this.revokeAndExit();
  return;
}
this.setData({ authorized: true });
```

### 运营表单和工作台验收

- 门店与公示共用 `utils/ops-settings-page.js`，隐藏清空受保护内容，返回时重新校验权限。确认结果、草稿复核和写入结果只能用于当前页面。受邀人兑换页面由服务端验证邀请码，不要求受邀人已有管理员权限。
- 订单推进、退款处理后，按当前筛选条件更新或移除记录，丢弃旧翻页结果。订单列表只保留摘要，收货电话和地址仅在详情展示。
- 下单须知和证照编辑互不覆盖。发布前比对已保存草稿，复核失败时停止发布。现有接口不提供跨管理员的原子版本检查。

### 会员资产、会员码和结算

- 会员开通状态由服务返回。`enabled:false` 回退旧功能。网络错误显示重试，避免用缓存的等级或余额确认付款。选卡仅影响展示，会员身份、可用积分及等级取自服务。
- 结算页先清空旧券列表和报价，会员查询、券分页完成后才允许试算。配送地址、履约方式、余额或券变化后立即清除旧报价。只接受最近一次请求且商品小计、配送费、各项抵扣和总计一致的返回值。未收到有效报价不能提交。
- 页面隐藏后清理会员码计时器、卡密和输入状态，忽略过期返回。会员码与核销券码分开。顾客离线预览不得包含活动密钥、真实卡号、人员身份或管理接口实现。
- 「我的券」只在顾客查看可用券时生成二维码，内容为原始 `benefitCode`。新券号的显示分组不写入二维码。切页、隐藏、到期或刷新列表时关闭出示层。商家扫码只填入券号，核对尾号并确认后才提交核销。手输仅去除新版标准分组间的空格，历史券保留原值。
- 回归见 `test/club-pages-checkout.test.js`、`test/club-pages-gifts.test.js`、`test/club-pages-scores.test.js` 和 `test/club-preview.test.js`。
