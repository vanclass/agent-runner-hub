# Process Management

Tools opens one movable, resizable [window](../../src-tauri/src/desktop_terminal/process_snapshot/window.rs) per Hub instance through the [shared builder](../../src-tauri/src/management_window.rs). Before Runner installation, [setup](../../src/hub/InstallationDialog.tsx) exposes the same action while the main menu is unavailable. Repeating the action activates the same window without restarting an active monitor. The header toggle controls native stacking and starts off on creation. Hub shutdown destroys the window. Hiding the Hub in the tray leaves it running.

The [read-only view](../../src/hub/processManagement/ProcessManagement.tsx) and [tree](../../src/hub/processManagement/snapshot.ts) use a new monitoring generation on creation. The [monitor](../../src/hub/processManagement/monitor.ts) samples immediately and targets one-second monotonic deadlines. It skips deadlines during acquisition. The first sample after opening or resuming establishes a CPU baseline and shows available memory. Minimizing or hiding this window suspends monitoring and invalidates pending results. Main-window focus and tray changes do not control sampling.

The view keeps the last successful readings on a transient error and marks them stale until a regular sample succeeds. It keys visible rows independently of their position in the hierarchy so a promoted session keeps its expansion state. The summary headings expose metric definitions and coverage by hover or keyboard focus. Closing drops the baseline and invalidates pending results without changing Runner execution.

## Ownership and coverage

The observed total combines three kinds of peer groups. Agent Runner Hub contains only Hub Native and WebView. Each named Runner tab has its own group, and standby sessions belong to the Background Runner Pool. Memory bars compare these groups with the measured overall subtotal. Collapsing a group leaves its contribution unchanged.

The [native command](../../src-tauri/src/desktop_terminal/process_snapshot/mod.rs) samples off the UI thread without retaining session locks over the interval. The [Hub monitor](../../src-tauri/src/desktop_terminal/process_snapshot/monitor.rs) admits one acquisition at a time and replaces history with current membership. Only WebView2 enumeration runs on the UI thread. The worker timeout cannot interrupt a synchronous provider stall. A timeout leaves its callback slot occupied until completion, including across reopen. Meanwhile new inventories omit WebView processes. The [Windows adapter](../../src-tauri/src/desktop_terminal/process_snapshot/windows.rs) queries each [Runner job](runner_terminals.md#runner-process-ownership) and uses the session binding. After promotion the tab ID takes precedence over the retained standby ID. The Hub projects only language, theme and sidebar tab IDs and names over a [display channel](../../src/hub/processManagement/window.ts). The sampler resolves the main window internally for Runner ownership and WebView attribution. The main WebView2 environment supplies the associated process group, which can be shared by views using its data folder. WebView2 excludes Crashpad processes even when the query succeeds, so the view marks measured WebView and Hub values as partial. The Hub counts each PID once. This hierarchy describes ownership, independent of Windows Task Manager presentation.

The [macOS adapter](../../src-tauri/src/desktop_terminal/process_snapshot/macos.rs) measures the native Hub only. WKWebView helper attribution is unavailable and the existing Runner launch restriction remains in effect.

CPU is the change in user and kernel time divided by monotonic elapsed time and active logical processors. Rates require matching PID and creation identity, positive elapsed time, nondecreasing counters and the same positive processor count. A missing observation breaks continuity. Each snapshot supplies one memory kind in bytes. Windows uses the private working set when EX2 returns the field and leaves it unavailable otherwise. macOS uses resident size, including shared pages. Both display in MiB. Incomplete groups retain measured subtotals with a partial label. An unavailable metric has no numeric value.

## Checks

- [Chromium interaction and partial coverage](../../tests/e2e/process-management.spec.mjs)
- [Windows Job Object and installed Runner checks](../../src-tauri/src/desktop_terminal/process_snapshot/windows_tests.rs)
- [Isolated Hub case](../../tests/native/webdriver/process-management.mjs) via the [native probe](native_automation.md#actual-hub-integration)
