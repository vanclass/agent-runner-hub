# Process Management

Tools opens a read-only snapshot. The [dialog](../../src/hub/processManagement/ProcessManagement.tsx) and [tree](../../src/hub/processManagement/snapshot.ts) use a new monitoring generation on every open. The first inventory shows memory immediately. A single follow-up establishes CPU rates. Further updates require manual refresh. Closing drops the baseline and invalidates pending results without changing Runner execution.

## Ownership and coverage

The observed total combines three kinds of peer groups. Agent Runner Hub contains only Hub Native and WebView. Each named Runner tab has its own group, and standby sessions belong to the Background Runner Pool. Memory bars compare these groups with the measured overall subtotal. Collapsing a group leaves its contribution unchanged.

The [native command](../../src-tauri/src/desktop_terminal/process_snapshot/mod.rs) samples off the UI thread without retaining session locks over the interval. The [Hub monitor](../../src-tauri/src/desktop_terminal/process_snapshot/monitor.rs) admits one acquisition at a time and replaces history with current membership. Only WebView2 enumeration runs on the UI thread. A timeout leaves its callback slot occupied until completion, including across reopen. Meanwhile new inventories omit WebView processes. The [Windows adapter](../../src-tauri/src/desktop_terminal/process_snapshot/windows.rs) queries each [Runner job](runner_terminals.md#runner-process-ownership) and uses the session binding. After promotion the tab ID takes precedence over the retained standby ID. Current Hub tab names come from the sidebar model. The calling WebView2 environment supplies the associated process group, which can be shared by views using its data folder. WebView2 excludes Crashpad processes even when the query succeeds, so the dialog marks measured WebView and Hub values as partial. The Hub counts each PID once. This hierarchy describes ownership, independent of Windows Task Manager presentation.

The [macOS adapter](../../src-tauri/src/desktop_terminal/process_snapshot/macos.rs) measures the native Hub only. WKWebView helper attribution is unavailable and the existing Runner launch restriction remains in effect.

CPU is the change in user and kernel time divided by monotonic elapsed time and active logical processors. Rates require matching PID and creation identity, positive elapsed time, nondecreasing counters and the same positive processor count. A missing observation breaks continuity. Each snapshot supplies one memory kind in bytes. Windows uses the private working set when EX2 returns the field and leaves it unavailable otherwise. macOS uses resident size, including shared pages. Both display in MiB. Incomplete groups retain measured subtotals with a partial label. An unavailable metric has no numeric value.

## Checks

- [Chromium interaction and partial coverage](../../tests/e2e/process-management.spec.mjs)
- [Windows Job Object and installed Runner checks](../../src-tauri/src/desktop_terminal/process_snapshot/windows_tests.rs)
- [Isolated Hub case](../../tests/native/webdriver/process-management.mjs) via the [native probe](native_automation.md#actual-hub-integration)
