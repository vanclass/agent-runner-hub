# Session Report

## 1. Task Info
- Task Number: 711
- Task Title: Inspect Hub and Runner process usage on demand
- Task Title (KR): 허브와 러너의 프로세스 사용량 조회
- Summary: Add a read-only process tree with CPU and resident memory per Runner tab and background pool.
- Summary (KR): 러너 탭과 백그라운드 풀별 CPU 및 상주 메모리 사용량을 읽기 전용 트리로 표시합니다.

## 2. Work Plan
- Trace existing session, Job Object, WebView and tab ownership. Check native API and dependency support.
- Collect bounded asynchronous measurements outside ownership locks and combine unique process observations in a shared model.
- Connect a localized expandable view to Tools. Verify refresh, promotion, exits and totals with focused tests and isolated Windows observations. Record Task Manager presentation and platform limits separately.

## 3. Work Summary
- Added Tools → Process Management in English and Korean. The existing menu controls dialog lifetime. The dialog owns loading, refresh, expansion and errors. The shared tree reads current tab names from the Hub model and folds the unique process readings into per-metric totals.
- The native Sessions registry remains the authority for Runner identity. The Windows adapter queries retained jobs for roots and descendants, prefers promoted tab IDs over retained standby IDs and lists the calling WebView2 environment separately. It collects no command lines. No launch, teardown, restart, recovery or containment paths changed.
- Opening or refreshing shares any pending request. There is no warm-up, history or timer-driven refresh. The samplers run sequentially on a blocking worker with one shared 300 ms interval and no ownership lock held across it. Lightweight per-PID reads need no worker per process. No parallel speedup was measured. The second inventory determines membership. Missing endpoints and identity changes cannot become measured CPU zeros.
- CPU is 100 times the change in user plus kernel seconds divided by actual monotonic elapsed seconds and active logical processors. Memory is current Windows working set or macOS resident size in MiB. PID deduplication prevents duplicate process totals, though shared pages can appear in multiple working sets. Partial sums and unavailable values have separate labels.
- Used existing Windows bindings and macOS libc for individual metric errors and current RSS without a system-wide scan. WebView2 environment membership can include shared views and excludes crashpad. macOS supports Hub self-observation only. Public WKWebView helper PIDs were unavailable and Runner launch remains restricted.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Live resource values are absent from retained session data, so only a requested snapshot samples them.
- Created docs/implementation_specs/process_management.md and registered it in IMPLEMENTATION_SPEC_INDEX.md. It explains the new handoff between src-tauri/src/desktop_terminal/process_snapshot and src/hub/processManagement, with links to Windows Rust tests, tests/e2e/process-management.spec.mjs and tests/native/webdriver/process-management.mjs.

## 4. Validation Evidence
- Source compatibility review covered QueryInformationJobObject and WebView2 Environment8 GetProcessInfos, Windows process counters and Apple getrusage and Mach task_info. Windows resolved Tauri 2.12.2, webview2-com 0.39.1 and windows-sys 0.61.2. Cargo check for desktop-terminal and native-io passed on Windows x64. libc 0.2.191 declarations were checked against the macOS adapter. Only the Windows Rust target was installed. No macOS build or runtime verification.
- Three focused Cargo process_snapshot tests passed, including the installed Runner test. An isolated registry launched two named tab bindings and one standby with independent jobs. Job lists contained three Python roots plus Codex and console hosts. The test checked root PIDs, unique membership, CPU identity and normalization, empty jobs, shared PID suppression, promotion, removal after exit and /help completion on a surviving session.
- Independent Windows psutil observation used only PIDs emitted by the test. The initial comparison encountered an exiting process. The corrected comparison retained exits explicitly. Seven still-readable working sets matched in bytes. Python PID 17984 measured 124727296 bytes and 1.576% CPU versus 1.95% over the shorter independent interval. Its child Codex PID 38772 measured 111181824 bytes and child console host PID 1360 measured 7581696 bytes. Two PIDs exited before independent comparison completed.
- npm run build passed. The first catalog check found literal PID and CPU headers. Both now use catalog keys and npm run test:i18n passed. The focused Chromium process-management.spec.mjs passed on the final UI with simulated IPC. It exercised Tools, tab names, expansion, partial and zero values, totals, request counts, manual refresh, promotion, exit and Escape. No native first-open latency was measured.
- Native GUI acceptance remains unverified. The isolated process-management probe stalled during Visual Studio environment preparation with a PowerShell child outstanding. Independent no-profile PowerShell startup also stalled. Canceled the affected command sessions and used the working command shell for the focused native Rust and Chromium checks. The probe never reached the Hub window. Live WebView membership, rendered native totals and uninterrupted execution across actual dialog interactions therefore remain unconfirmed.
- WG1 Task Manager presentation was not observed. Task Manager was already running outside the fixture and could not be treated as an isolated window. No interaction or grouping workaround was attempted. Native process parentage above does not establish Task Manager grouping.
- Specification links and anchors resolved. Checked ownership, support limits and caller behavior against source separately. UTF-8, LF, Korean catalog integrity and git diff --check passed.

## 5. User Verification Message
- Open Tools → Process Management to inspect the last requested snapshot. Expand a group for individual names and PIDs. Refresh after promoting a standby or closing a tab.
- Remaining acceptance requires a working Windows native probe environment and safely isolated Task Manager presentation. macOS compatibility was reviewed from source only.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"711","task_workload_id":"ed69ea2954a94e519744a8f46469caae"}
<!-- TASK_END_RUNTIME_METADATA_END -->
