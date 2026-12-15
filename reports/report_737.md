# Session Report

## 1. Task Info
- Task Number: 737
- Task Title: Independent Process Management window with native pinning
- Task Title (KR): 프로세스 관리 독립 창과 항상 위에 표시 기능
- Summary: Move the manual process view into a single non-modal window and preserve Hub-owned measurements and session isolation.
- Summary (KR): 허브가 측정과 세션을 계속 관리하며 독립 창에 읽기 전용 결과와 최신 탭 이름을 제공합니다.

## 2. Work Plan
- Trace the desktop window factory, WebView enumeration and session attribution. Reuse the independent window lifecycle, restrict process access, synchronize display settings and names, and retire samples on close. Exercise focused tests and native interactions including stacking, delayed callbacks and shutdown.

## 3. Work Summary
- Moved the process tree from ApplicationMenu's dialog into an independent desktop entry. Tools and mandatory first-run setup both open it. Repeated activation reuses the native window. Closing it retires its generation, while actual Hub shutdown also destroys it. The main view recovery and tray paths preserve it.
- Extracted management_window.rs from the Project Management builder. Both paths use Instance.webview and Windows activation. Process Management has no project transport, destination handling, installation check or inherited main capability.
- The per-app ProcessWindow owns creation and a display channel for language, theme and tab IDs and names. The main Hub remains the only session and inventory authority. A native broker resolves main for Jobs and WebView2. A caller-based sampler would have used the wrong session label and WebView environment. The process window can subscribe, sample the current generation and set or read its own stacking only. Removed the renderer-owned monitor command and all modal callers.
- The native Monitor serializes acquisitions because each CPU interval depends on the preceding counters. A worker owns the sampling lock through completion, even during close. A separate existing callback guard covers WebView enumeration across timeout and reopen. No refresh schedule was added. The header uses localized text, pressed state, a check mark and native readback.
- Updated docs/implementation_specs/process_management.md and its IMPLEMENTATION_SPEC_INDEX.md route for the new lifecycle and retained hierarchy. Checked the AgentRunnerHub project policy index and applied runner_information_retrieval_policy.md. Only the initial inventory, its CPU follow-up and manual refresh require fresh process data.

## 4. Validation Evidence
- Build and English/Korean catalog checks passed, including 1,288 keys. Reviewed the expanded English and compact Korean process layouts. Final focused Chromium selection passed 39 checks for the process view, setup, application menus and live preferences. Project Management renderer regressions passed in the first combined run.
- The first setup run exposed a missing display command in runner-transport.mjs. The 13 setup checks passed after correcting the fixture. A broader preference run timed out after 120 seconds with 16 tests unrun. Corrected the same mock omission in the shell fixture. Separate storage assertions expect missing notification sound fields including projectCompleted. The unchanged preferences.ts restoration calls notificationSounds.ts, which maps previous categories even for absent selections. Those unrelated assertions remain outside the process change.
- Rust passed 10 focused sampler, activation, view recovery and instance checks. The separately enabled installed_process_snapshot test also passed. It checked three owned Jobs with nine unique processes, promotion, command completion and exit. A controlled callback held past the worker timeout and close prevented duplicate enumeration. A late result could not replace new history. Chromium also discarded the retired view's delayed response.
- WebView2 GetProcessInfos and collection access remain synchronous inside main.with_webview. The worker waits up to one second for delivery. That timeout does not bound a provider call already running on the UI thread. No thread transfer or stall immunity is assumed. macOS behavior remains untested on this Windows host.
- The final Windows test:native:probe process-management case passed in 016abf40-d986-4b58-9b4c-aa9612439cba. Setup showed Hub measurements before installation. The process window was denied the installation reader and main was denied snapshot access even with the active generation. Tools opened HWND 3736458, resizing changed its width and repeated activation after minimize retained its handle, generation and readings. An independent WinForms application raised an ordinary window and verified actual Z-order and style both pinned and unpinned. One early run reported unexpected order. After adding native style diagnostics, three subsequent runs passed that check. The first mismatch was not reproduced.
- Language, theme and a renamed tab updated without reopening. Independent close left Runner execution intact and reopening reset pinning. The hierarchy included Hub PID 20004, six WebView PIDs, named sessions and a standby pool. Standby PID 20988 followed its session into a tab, then disappeared after exit. The probe checked distinct PIDs and subtotal rounding, switched tabs and observed completed Runner work. Ten manual samples took 8.3 to 16.4 ms with 90 main-window native visibility replies and a maximum observed latency of 28.4 ms. These are normal-provider observations.
- An earlier tray check timed out with the probe's externally displayed HWND. Synchronizing Tauri visibility in the fixture before native Close resolved it. Refresh still worked with main hidden. Exit with the process window open returned code 0, released the listener and needed no forced stop. Transient isolation was checked through per-app state and shared Instance construction, without a separate simultaneous transient desktop run. Checked source references, UTF-8, LF, and git diff whitespace.

## 5. User Verification Message
- Open Tools → Process Management or use Process Management during first-run setup. Use Always on top to pin and unpin, and Refresh for further measurements. Windows interaction and installed Runner attribution passed. The synchronous WebView2 provider can still stall the UI. macOS interaction and simultaneous transient windows were not exercised.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"737","task_workload_id":"eec2cffb18f743b08167bf4e097602b7"}
<!-- TASK_END_RUNTIME_METADATA_END -->
