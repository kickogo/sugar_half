# Research: WeChat runtime timeout and slow launch

- Query: Diagnose the generic `Error: timeout` emitted only from `WAServiceMainContext.js`, including the later `[Violation]` timer/message-handler warnings and 110487 ms launch time.
- Scope: internal
- Date: 2026-09-03

## Findings

### 1. The reported plain timeout is unlikely to be created by application code

- A repository-wide search found no application `setInterval` call. The earlier stack frame `appservice/<setInterval callback function>` therefore does not map to this repository.
- The only production timeout wrapper is the payment adapter at `miniprogram/services/payment.js:17-32`. It runs only during `wx.requestPayment`, waits 15 seconds, and rejects with the distinct text `requestPayment:fail timeout` plus code `PAYMENT_CLIENT_TIMEOUT`. It cannot explain a plain `Error: timeout` during startup or while opening the license page.
- The only other application timer is the 300 ms goods-search debounce at `miniprogram/pages/goods/goods.js:338-348`; it is cleared before reuse and is unrelated to startup, My, or business licenses.
- The supplied error has no page script, service module, cloud function, or application callback frame. Together with the earlier internal `__subPageFrameEndTime__` null failure after a WXML compile error, this most strongly indicates stale/inconsistent Developer Tools runtime state during automatic hot reload.
- `project.private.config.json:3` enables `compileHotReLoad`, overriding the checked-in `project.config.json:21` value. The simulator is using base library 3.15.2 from `project.private.config.json:24`. This configuration supports the hot-reload explanation.

### 2. The `[Violation]` timer lines do not prove that business code scheduled slow timers

- DevTools reports callback execution duration in messages such as `[Violation] setTimeout handler took 245ms`; it does not identify who scheduled the callback.
- There is no entry-page or app-startup timer in the source. `miniprogram/app.js:3-14` only assigns the environment and calls `wx.cloud.init`.
- The startup entry is `pages/index/index` because it is first in `miniprogram/app.json:2-4`. Its script has no `require`, loop, parsing job, synchronous storage read, or timer. Its WXML is small and its page configuration has no components (`miniprogram/pages/index/index.json:1-3`).
- Consequently, a message handler reported at about 11 seconds and repeated internal `setInterval`/`setTimeout` violations are not explained by synchronous entry-page JavaScript. They are more consistent with simulator compilation/instrumentation, stale hot-reload state, large-package processing, or host-machine load.

### 3. Package weight can amplify DevTools compile and simulator launch cost

- The local `miniprogram/` tree contains 90 files totaling 12,494,592 bytes, before any uploader transformations.
- The largest files are local PNGs: `miniprogram/image/banners/背景.png` (1,703,637 bytes), `cake_02.png` (1,417,239), `cake_01.png` (1,363,124), and four goods images between roughly 1.16 MB and 1.19 MB.
- No `subpackages` are declared in `miniprogram/app.json`; `lazyCodeLoading: requiredComponents` at `miniprogram/app.json:26` does not split those local images or pages into independent packages. It also provides no entry-page benefit because the entry page declares no components.
- This package weight is a credible contributor to slow recompilation/hot reload. It does not by itself explain a 110-second JavaScript handler, so the extreme launch time should still be treated as a Developer Tools/runtime incident until reproduced on a clean restart or real device.

### 4. Startup and recently touched pages do make asynchronous cloud calls, but they are caught

- Home starts `getCartList` immediately from `onShow` (`miniprogram/pages/index/index.js:13-28`). The call is asynchronous and its rejection is caught and logged; it should not block the JavaScript thread for 11 seconds.
- My starts two independent cloud-backed loads from `onLoad` (`miniprogram/pages/my/my.js:25-32`): staff capability and public overview. Both chains catch rejection (`miniprogram/pages/my/my.js:57-71` and `78-81`). They can expose cloud cold-start/network latency but do not contain synchronous heavy work or timers.
- Business licenses calls `publicContentService` from `onLoad` and catches failure into the page error state (`miniprogram/pages/business-licenses/business-licenses.js:14-23`). Its repaired conditional chain is now adjacent and valid: `wx:if`, two `wx:elif`, then a wrapping `block wx:else` at `miniprogram/pages/business-licenses/business-licenses.wxml:2-12`.
- The client wrapper calls `wx.cloud.callFunction` at `miniprogram/services/public-content.js:11-19`. Its catch replaces raw failures that lack an application `code` with generic `SERVICE_ERROR`, which makes timeout diagnosis less specific at the page layer.
- The license cloud handler queries up to 100 published records and then validates image accessibility (`cloudfunctions/publicContentService/service.js:65-74`). Validation can call `cloud.getTempFileURL` in batches of 50 (`cloudfunctions/publicContentService/index.js:8-19`). If the timeout reproduces only on this page, those two remote operations are the specific server-side spans to inspect.
- `node --check` passed for app startup, My, business-license, client service, and `publicContentService` JavaScript. The targeted `node --test test/public-content-pages.test.js` suite also passed all 3 tests.

### 5. Recommended targeted diagnostic sequence

1. In WeChat Developer Tools, clear compile/cache data, close and reopen the project, and perform one normal compile with automatic hot reload disabled. If the plain timeout and internal timer violations disappear, classify the incident as stale DevTools runtime state after the prior WXML compile failure.
2. Reproduce once on a real-device preview. If device launch is normal while the simulator remains near 110 seconds, focus on Developer Tools/base-library/host performance rather than page logic.
3. Record which page is visible when the timeout appears and whether its UI reaches `ready`, `empty`, or `error`. A generic stack without that context cannot distinguish an internal watchdog from a cloud SDK request timeout.
4. If it occurs on Home, inspect the `getCartList` cloud invocation for that timestamp. If it occurs on My, inspect `orderService/getCapabilities` and `publicContentService/getPublicOverview`. If it occurs only on Business Licenses, inspect `publicContentService/getPublishedLicenses`, database query duration, and `getTempFileURL` duration.
5. For one diagnostic build, log action name, start/end timestamp, and the unmodified rejection object around `miniprogram/services/public-content.js:14-19`; the current wrapper intentionally hides raw SDK timeout details. Do not add a generic client `Promise.race` timeout as the first fix because it would only relabel the failure.
6. Separately reduce package pressure: compress/resize the multi-megabyte PNGs, serve product imagery from cloud storage/CDN where appropriate, and introduce subpackages for non-tab pages. Re-measure launch only after the clean-runtime test so package optimization is not confused with the hot-reload failure.

## Files Found

- `miniprogram/app.js` — minimal app startup; initializes CloudBase and contains no timers.
- `miniprogram/app.json` — defines the Home entry, all pages in one package, and required-components lazy loading.
- `project.private.config.json` — enables automatic compile hot reload and selects base library 3.15.2.
- `miniprogram/pages/index/index.js` — starts the cart-count cloud call on every Home `onShow`.
- `miniprogram/pages/index/index.wxml` — small entry-page view with one 1.36 MB local hero image reference.
- `miniprogram/pages/my/my.js` — starts staff and public-overview requests on initial load; both catch rejection.
- `miniprogram/pages/business-licenses/business-licenses.js` — loads published licenses and maps failures to an error state.
- `miniprogram/pages/business-licenses/business-licenses.wxml` — contains the repaired conditional/list structure.
- `miniprogram/services/public-content.js` — cloud-call wrapper that masks raw unclassified failures.
- `cloudfunctions/publicContentService/service.js` — published-license database query and file-access filtering.
- `cloudfunctions/publicContentService/index.js` — batched `getTempFileURL` resolver.
- `miniprogram/services/payment.js` — the sole deliberate 15-second application timeout, with distinguishable error text.

## Code Patterns

- Startup cloud request with contained rejection: `miniprogram/pages/index/index.js:13-28`.
- Concurrent lifecycle-triggered service calls with contained rejection: `miniprogram/pages/my/my.js:25-32`, `57-81`.
- Four-state page load with contained rejection: `miniprogram/pages/business-licenses/business-licenses.js:14-23`.
- Remote error normalization that loses raw SDK details: `miniprogram/services/public-content.js:14-19`.
- Database query followed by storage metadata resolution: `cloudfunctions/publicContentService/service.js:65-74`, `cloudfunctions/publicContentService/index.js:8-19`.
- Payment-only timeout wrapper: `miniprogram/services/payment.js:17-32`.

## External References

- None consulted. The diagnosis is based on the supplied runtime stacks, project configuration, repository search, local package measurement, syntax checks, and the targeted page test.

## Related Specs

- `.trellis/spec/frontend/state-management.md` — asynchronous page state must expose loading, empty, ready, and error outcomes.
- `.trellis/spec/backend/error-handling.md` — service failures should preserve stable error categories and actionable diagnostics.
- `.trellis/spec/backend/logging-guidelines.md` — logs should identify operation boundaries without exposing sensitive data.
- `.trellis/tasks/09-03-address-book-checkout/prd.md` — active task context; the timeout investigation touches shared app startup and My/public-content behavior but is not caused by address CRUD logic in the inspected paths.

## Caveats / Not Found

- The supplied plain stack contains no route, action, call ID, network timing, or application frame, so it cannot conclusively identify a specific cloud function.
- No CPU profile, DevTools performance trace, cloud invocation log, or real-device reproduction was available.
- Local source size is not identical to the final upload package size, but the measured multi-megabyte local assets still establish significant compile/simulator input weight.
- The targeted test validates page structure/contracts; it does not emulate Developer Tools hot reload, image decoding, network latency, or CloudBase cold starts.
