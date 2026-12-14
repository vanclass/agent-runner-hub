# Process Management

Tools opens a read-only snapshot. The [dialog](../../src/hub/processManagement/ProcessManagement.tsx) and [tree](../../src/hub/processManagement/snapshot.ts) share an in-flight request. Only opening and manual refresh request data. Closing discards the result without changing Runner execution.

## Ownership and coverage

The observed total combines three kinds of peer groups. Agent Runner Hub contains only Hub Native and WebView. Each named Runner tab has its own group, and standby sessions belong to the Background Runner Pool. Memory bars compare these groups with the measured overall subtotal. Collapsing a group leaves its contribution unchanged.

The [native command](../../src-tauri/src/desktop_terminal/process_snapshot/mod.rs) samples off the UI thread without retaining session locks over the interval. The later membership determines the rows. The [Windows adapter](../../src-tauri/src/desktop_terminal/process_snapshot/windows.rs) queries each [Runner job](runner_terminals.md#runner-process-ownership) and uses the session binding. After promotion the tab ID takes precedence over the retained standby ID. Current Hub tab names come from the sidebar model. The calling WebView2 environment supplies the associated process group, which can be shared by views using its data folder. WebView2 excludes Crashpad processes even when the query succeeds, so the dialog marks measured WebView and Hub values as partial. The Hub counts each PID once. This hierarchy describes ownership, independent of Windows Task Manager presentation.

The [macOS adapter](../../src-tauri/src/desktop_terminal/process_snapshot/macos.rs) measures the native Hub only. WKWebView helper attribution is unavailable and the existing Runner launch restriction remains in effect.

CPU is the change in user and kernel time divided by monotonic elapsed time and active logical processors. Missing or incompatible samples have no CPU value. Memory is current working set on Windows and resident size on macOS, displayed in MiB. Sums can include shared pages in multiple processes. Incomplete groups retain measured subtotals with a partial label. An unavailable metric has no numeric value.

## Checks

- [Chromium interaction and partial coverage](../../tests/e2e/process-management.spec.mjs)
- [Windows Job Object and installed Runner checks](../../src-tauri/src/desktop_terminal/process_snapshot/windows_tests.rs)
- [Isolated Hub case](../../tests/native/webdriver/process-management.mjs) via the [native probe](native_automation.md#actual-hub-integration)
