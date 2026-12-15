# Session Report

## 1. Task Info
- Task Number: 736
- Task Title: Bounded process sampling and private working set measurement
- Task Title (KR): 프로세스 표본 수집 제한 및 전용 작업 집합 측정
- Summary: Retain CPU observations across manual refreshes and distinguish Windows private working set from macOS resident memory.
- Summary (KR): 수동 새로 고침 간 CPU 표본을 유지하고 Windows 전용 작업 집합과 macOS 상주 메모리를 구분합니다.

## 2. Work Plan
- Trace Task 733 findings through the native sampler, dialog and metric aggregation.
- Tie rate history to the monitoring lifetime, limit acquisition and callback admission, and warm CPU once on open.
- Validate Windows EX2 and preserve independent coverage, attribution and localized memory labels.
- Exercise focused regressions, a delayed native callback and one-second experimental refresh with installed Runners. Compare timings and record host limits.

## 3. Work Summary
- The Hub owns Monitor independently of Sessions. The main window opens a generation and retires it on dialog cleanup. Destruction also drops history. One guard spans admission through blocking-worker completion. A separate guard travels with WebView2 enumeration through callback return or dispatch failure. Timeout drops only the receiver. Later inventories can still show Hub and Runner data. No queue, automatic refresh, independent window, disk metric or PID parameter was added.
- The native sampler replaces its map with successful current observations. CPU equals 100 × change in user plus kernel seconds / actual monotonic seconds / active logical processors. New, missing, reused, decreasing or nonpositive-interval observations and zero or changed processor counts provide no rate. Current group membership controls attribution. Serial reads preserve PID priority and use one limited-query handle at a time. Task 733's retained serial timings left ample headroom without parallel fan-out.
- Opening shows the first memory readings before one delayed follow-up for CPU. Manual refresh acquires once. A generation-local promise shares work while a reopened dialog waits for the prior worker to drain. A renderer promise alone could not account for native callbacks that outlive a timeout.
- Each snapshot identifies one memory kind. Windows EX2 requires API success, returned cb covering PrivateWorkingSetSize and a written field. The adapter probes the actual capability. Unsupported or failed readings remain null with no total working set fallback. macOS retains native resident bytes. The localized tree keeps per-metric coverage and measured-memory shares. Empty pools still display zero but cannot turn missing observations into measured totals.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. The one opening follow-up obtains the second endpoint unavailable from a fresh history. Updated docs/implementation_specs/process_management.md for the new lifetime and memory semantics. IMPLEMENTATION_SPEC_INDEX.md still routes to process_snapshot/mod.rs, ProcessManagement.tsx and both process-management browser probes. Verified the spec links and checked adjacent descriptions for superseded behavior.

## 4. Validation Evidence
- Windows x64 build 26200. A Python ctypes self-probe used PROCESS_QUERY_LIMITED_INFORMATION and a 96-byte EX2 with cb initially zero and an unwritten-field sentinel. At 0, 16 and 32 MiB additional touched memory, all nine readings matched SystemProcessInformation private working set exactly between stable endpoints, with PID and creation FILETIME matched. Returned cb was 96. Private bytes were 21,344,256 / 38,125,568 / 54,902,784 vs total 29,974,528 / 46,759,936 / 63,537,152. Separate acquisition paths observe the same OS counters.
- The background Windows Tauri process-management case passed with installed Runners. Rendered heading “Private working set”, 29 unique PIDs on reopen, two named tabs (176.2 and 173.7 MiB), 140.4 MiB standby subtotal, Hub Native 0.9% and 7.9 MiB, WebView subtotal 199.7 MiB, overall partial 9.6% and 697.9 MiB. Verified promotion with retained root PID, expanded group rounding bounds, refresh, /help completion and removal on exit. Resources released. Evidence in temp/native-probe/287d5b79-63bf-4266-beeb-e135d04271f3/process-management/evidence.json.
- Ten manual-button deadlines one second apart after /help, ten completions. Renderer click to aria-busy false averaged 6.15 ms (4.6–8.3 ms). Task 733 idle paired mean/max was 310.6/313.1 ms, retained prototype 7.0/8.6 ms. This run did not reproduce Task 733's artificial active load or match its PID cohort. No foreground timing or isolated COM latency claim.
- npm run test:i18n passed four checks and catalog validation. Focused Chromium process-management.spec.mjs passed all three after correcting a test selector that included body row headers. Covered zero and unavailable, missing private readings with an empty pool, partial coverage, shares, promotion, exit, drainage, first memory before CPU and Korean resident labeling. TypeScript and Vite built in the native harness.
- Direct locked Cargo lacked a checkout lockfile. Used project staging via tools/hub-native.mjs. First WebDriver attempt saw the build lease change at Rust completion. Retried after release with no lock edits. git diff --check passed. LF and UTF-8 checked.
- Focused Rust process_snapshot selection passed six tests. The separate ignored installed_process_snapshot test was not run. The WebDriver probe exercised live sessions. Rust covered elapsed time, CPU normalization, zero, reuse, missing and replaced baselines, count changes, deduplication and EX2 short, untouched, failed and zero responses.
- The native delay test queued one real WebViewRequest at the dispatch boundary, held it while the worker waited through the one-second receive timeout, closed and reopened the monitor before the wait ended and rejected overlapping acquisition and stale publication. After the worker drained, 100 more enumeration attempts admitted zero callbacks. Late delivery failed and the slot remained occupied until the callback object dropped. The next dispatch succeeded. This exercises the native guard and receiver with controlled dispatch. It does not force a hang inside the synchronous UI-thread WebView2 COM call. A provider that blocks the UI thread itself can still stall interaction.
- No macOS or older Windows host run. macOS native-only resident acquisition was reviewed in source and exercised via a frontend fixture. WKWebView helpers and macOS Runner attribution remain unavailable. WebView2 excludes Crashpad. No physical disk or general I/O measurements.

## 5. User Verification Message
- Open Tools → Process Management to see current memory and the first CPU rates after a short warm-up. Refresh updates the snapshot once. Windows shows private working set and macOS shows resident memory. Partial values cover only observed readings. Reopening starts fresh.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"736","task_workload_id":"a4b9a55dcd8a40ab8b9a8265443e4ab0"}
<!-- TASK_END_RUNTIME_METADATA_END -->
