# Session Report

## 1. Task Info
- Task Number: 572
- Task Title: Keep Hub desktop notification popups topmost without activation
- Task Title (KR): Hub 데스크톱 알림 팝업의 비활성 최상위 표시 보장
- Summary: Restore topmost Z-order for the shared Windows notification popup on initial display, hide/show reuse and newly added cards, independently of geometry changes, while keeping it nonactivating.
- Summary (KR): 공유 Windows 알림 팝업이 최초 표시, 숨김 후 재표시, 새 카드 추가 시 위치 변경 여부와 무관하게 최상위 순서를 다시 확보하고 포커스를 가져가지 않도록 수정한다.

## 2. Work Plan
- Scope: project-owned AgentRunnerHub only. Shared native owner `src-tauri/src/desktop_notifications.rs`, the popup renderer `src/hub/DesktopNotificationStack.tsx` (only to signal card entry), the existing native acceptance `tests/native/webdriver/desktop-work-toasts.mjs` and its registration in `tools/native-probe/hub.mjs`, plus the Desktop notifications implementation spec section if the contract text changes.
- Cause hypothesis from source inspection (to be confirmed on the actual Windows host before the fix): the popup is created with `always_on_top(true)` (tao maps it to `WS_EX_TOPMOST`), but its place inside the topmost band is set only once by `position()` with `HWND_TOPMOST`, and only when the geometry differs. `position()` returns early on unchanged geometry, `shape()` shows and hides with `SWP_NOZORDER`, and the already-visible card path sends no Z-order call. Any topmost-band window that appears or is activated after the popup was first placed therefore stays above it for every later display, hide/show reuse and added card.
- Reproduce first: add a native acceptance case using a dedicated fixture-owned PowerShell/Win32 process. It creates its own overlapping windows (a topmost-band window and an ordinary window), then observes the real Hub popup through native Z-order traversal, `WindowFromPoint` at card positions, the `WS_EX_TOPMOST`/`WS_EX_NOACTIVATE` styles and `GetForegroundWindow`. Run it against the unmodified build to confirm the cause.
- Fix in the existing shared owner: `position()` changes geometry only (`SWP_NOZORDER`). A single topmost-ordering helper (`HWND_TOPMOST`, `SWP_NOACTIVATE|SWP_NOMOVE|SWP_NOSIZE`) runs when the popup becomes visible (initial display and hide/show reuse, merged into the show `SetWindowPos`) and once when a new card enters an already-visible stack. The renderer marks the region update in which a new card ID first appears, so animation frames do not issue Z-order calls. Do not add polling or timers, and do not force the foreground. Keep `WS_EX_NOACTIVATE`/`WM_MOUSEACTIVATE` and route failures through the existing `PopupFailure` diagnostics with a new Z-order code.
- Validate: `cargo check`/build through the native probe, a TypeScript build, and the focused Chromium popup tests if they touch region dispatch. Then run the new native Z-order case plus the existing `desktop-work-toast-clicks`, `desktop-work-toast-displays` (two displays are present) and `desktop-workload-export-click` cases on the actual host. Record native observations separately from fixture or internal-state evidence, and mark anything unobservable (for example foreground activation refused by Windows foreground lock) as unverified.

## 3. Work Summary
- Confirmed cause (actual Windows host, unmodified build): the popup carries `WS_EX_TOPMOST` from `always_on_top(true)`, but its position inside the topmost band was set only by `position()` via `HWND_TOPMOST`. That call ran only when geometry differed; the unchanged-position early return skipped it. Showing and hiding in `shape()` used `SWP_NOZORDER`, and the already-visible card update path issued no Z-order call at all. A topmost-band application window that appeared after the popup was first placed therefore stayed above it permanently, including for later cards. Ordinary non-topmost windows never covered the popup, including while active or when switching between them.
- Affected native paths: `position()` (geometry and Z-order combined), `shape()` show transition (`SWP_NOZORDER`) and `desktop_notifications_region` for an already-visible stack (no ordering).
- Correction in the shared owner `src-tauri/src/desktop_notifications.rs`:
  - `position()` now changes geometry only (`SWP_NOZORDER`).
  - The show transition in `shape()` uses `HWND_TOPMOST` with `SWP_SHOWWINDOW|SWP_NOACTIVATE`, so initial display and hide/show reuse both retake the top of the topmost band. Hide keeps `SWP_NOZORDER`.
  - A new `order_topmost()` issues one `SetWindowPos(HWND_TOPMOST, SWP_NOACTIVATE|SWP_NOMOVE|SWP_NOSIZE)` when a card enters an already-visible stack. Its failures go through the existing `PopupFailure` diagnostics as `order-window` / `WORK_POPUP_ZORDER_FAILED`.
  - The `desktop_notifications_region` command gained an `entered` argument.
- Renderer `src/hub/DesktopNotificationStack.tsx`: buttons carry `data-card`. `useCardRegions` sets `entered` only on the region dispatch in which a card ID first appears, so animation frames issue no Z-order calls. No polling, timers, foreground calls or event-admission changes were added. `WS_EX_NOACTIVATE`/`WS_EX_TOOLWINDOW`, `WM_MOUSEACTIVATE`→`MA_NOACTIVATE`, placement, regions, clicks, dismissal and preferences are unchanged. Every notification source (Runner work, Task Published, Project Management, Workload export) uses this single window, so all of them get the correction.
- Tests:
  - New native case `desktop-work-toast-zorder` in `tests/native/webdriver/desktop-work-toasts.mjs`, registered in `tools/native-probe/hub.mjs`. It uses a dedicated fixture-owned PowerShell/Win32 process (exact child handle) that creates its own ordinary and topmost windows over the popup area and observes the real popup HWND.
  - The existing native region calls now pass `entered: false`.
  - `tests/e2e/desktop-work-toasts.spec.mjs` asserts the `entered` dispatches.
- Specification decision: existing specification updated. `docs/implementation_specs/hub_preferences.md#desktop-notifications` now describes the Z-order contract and lists the new native case. Source and test routes are unchanged.
- Encoding: all edited files remain LF and UTF-8 without BOM. Korean comments in `desktop_notifications.rs` and `DesktopNotificationStack.tsx` were not in the edit ranges and were verified readable (no U+FFFD).

## 4. Validation Evidence
- Baseline reproduction (actual host, unmodified source; evidence `temp/native-probe/c6a568a8-573a-400f-af51-16a48d0be014`, log `temp/baseline-run.log`): `desktop-work-toast-zorder` FAILED at "Added card did not restore topmost ordering". Native observations:
  - `above.topmost=false` and `cardHit=false` (`WindowFromPoint` at the card did not resolve to the popup).
  - The initial display and ordinary-window switching steps passed on the baseline.
  - The hide/show reuse step was not reached on the baseline, so its pre-fix failure was not separately observed; the cause there is established by the `SWP_NOZORDER` show path.
- Fixed build (evidence `temp/native-probe/a889e7d6-89c0-4ee5-a490-e0eff1439db7`): `desktop-work-toast-zorder` PASSED. Actual native observations for the popup HWND, with fixture windows overlapping its area on the primary display:
  - Initial display above an active ordinary window.
  - Application switching between two fixture ordinary windows: each was actually activated (`GetForegroundWindow` matched it), and the popup stayed above both.
  - A topmost fixture window shown after display covered the popup (cyan pixel). The next added card restored it above with unchanged geometry.
  - After hide and with the topmost window raised again, reuse showed the popup above everything.
  - At every step: `WS_EX_TOPMOST`, `WS_EX_NOACTIVATE` and `WS_EX_TOOLWINDOW` present; the card pixel differs from the fixture color beside it; the gap above the cards hit-tests to the underlying window, not the popup.
  - The foreground window was unchanged by every popup display and never the popup; the Hub process recorded no activation.
- Same fixed build:
  - `desktop-work-toast-displays` PASSED: two-display placement, fallback, region diagnostics.
  - `desktop-workload-export-click` PASSED: click → Explorer selection.
  - `desktop-work-toast-clicks` PASSED when run alone (`temp/native-probe/bde4825f-f3a9-44aa-86d3-76a83c2b2e2b`): stacking order, clipboard click, Activate-Hub click, minimized state.
- `desktop-work-toast-clicks` failed in the combined invocation only, with the lifecycle assertion "Test Hub acquired foreground activation" at its final stage. That case deliberately clicks the Activate-Hub card, which calls `activate_hub`. It ran right after the Z-order case, whose fixture windows had legitimately held the foreground and then closed; Windows then allowed that intended activation. The popup never became foreground. Classified as order-dependent harness interaction, not a product regression; the standalone run on the same build passed.
- `npm run build` (tsc + Vite) passed. `npm run test:e2e -- desktop-work-toasts.spec.mjs` passed: exactly one `entered` dispatch for the initial cards, one for the promoted overflow card, none during animation frames.
- Fixture versus native evidence: the Chromium spec proves only renderer dispatch semantics. The Z-order, hit-test, pixel, style and foreground claims come from actual Win32 observations on this Windows 11 host.
- Not verified:
  - Covering by windows in elevated or higher-band surfaces (UIAccess, Start menu, fullscreen exclusive apps). These are outside the topmost band and not addressed.
  - A topmost-band window activated while the popup stays visible with no new card keeps covering it until the next card or reuse. This is by design: there is no polling.

## 5. User Verification Message
- The Hub notification popup now moves back on top when it appears, when it is shown again after hiding, and each time a new card arrives. It does this without taking focus. Optional check: open an always-on-top window (for example Task Manager with "Always on top") over the bottom-right popup area, then trigger a notification. The popup should appear above it, and the window you were typing in should keep focus.
- Known limit: if another always-on-top window is activated while a popup is already showing, it stays above until the next notification arrives. This is intentional, because there is no periodic re-raising.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"572","task_workload_id":"e80985fe93ed4b46b06e327e6ea737aa"}
<!-- TASK_END_RUNTIME_METADATA_END -->
