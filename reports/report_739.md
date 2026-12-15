# Session Report

## 1. Task Info
- Task Number: 739
- Task Title: Live monitoring in the Process Management window
- Task Title (KR): 프로세스 관리 창의 실시간 모니터링
- Summary: Automate visible-window sampling and preserve inspection context with localized metric help.
- Summary (KR): 창이 보이는 동안 측정을 자동화하고 탐색 상태를 유지하며 지표별 도움말을 제공합니다.

## 2. Work Plan
- Coordinate opening, CPU warm-up and subsequent acquisitions on one monotonic schedule. Reset continuity on resume and retain native serialization, attribution and callback admission.
- Preserve the keyed tree and last good readings, stabilize columns and replace manual actions and static notes with localized help.
- Exercise slow and retired requests in Chromium and observe the real Windows Hub with installed sessions. Compare cadence, cost and interactions with Tasks 733 and 736.

## 3. Work Summary
- Replaced manual refresh and the separate CPU warm-up with one visibility-aware monotonic scheduler. A busy acquisition skips elapsed deadlines. Native work remains serialized to protect CPU history, and WebView admission and attribution are unchanged.
- Added native window activity notifications because Windows WebView2 left document.hidden false when minimized. A new visibility epoch ignores stale responses and discards the old baseline on resume. Pin confirmation now waits off the UI thread for the queued Windows style change.
- Kept the last good tree visible on temporary failure, with explicit stale status. Keyed rows and independent expansion state survive promotion and batched toggles. Fixed numeric columns, aligned summaries and localized hover/focus help replace the static paragraph.
- Updated the feature specification, registration summary and focused browser and Windows probes. Measurement still covers CPU and memory only.

## 4. Validation Evidence
- Windows x64 debug Tauri with installed Runner sessions, 16 logical processors. npm run test:native:probe -- --case process-management with the installed root passed. Evidence at temp/native-probe/3ee05abf-b27b-4ba5-806c-8a3ca0e8d0c3/process-management/evidence.json. The ordinary library and frontend builds passed. The fixture exited normally with code 0, no force and resources released.
- Ten successive automatic IPC acquisitions during tab changes after /help averaged 10.93 ms from dispatch through callback (7.0–25.5). Nine start gaps averaged 999.41 ms (989.8–1009.3). Maximum outstanding was one. The main view returned 107 window visibility queries with a 34.9 ms maximum. These are IPC observations, not paint times or isolated COM latency.
- Over those ten readings Hub Native averaged 0.390% of machine CPU and 9.09 MiB private working set (9.07–9.13). In shorter single-tab phases, native CPU time divided by wall time and 16 was 0.092% minimized (6.39 s) and 0.057% restored (6.91 s). Native total working set changed by −140 and +4 KiB respectively. Short sequential observations include startup activity and different window states. They cannot isolate monitoring cost, WebView overhead or long-term growth.
- Two named tabs used 175.4 and 174.6 MiB with a 120.1 MiB pool. The 28-PID observed subtotal was 6.0% and 671.3 MiB. Later inventory grew to 44 PIDs and 862.0 MiB, then 29 PIDs after removal. Task 736 had 29 PIDs at 9.6% and 697.9 MiB, with tabs at 176.2 and 173.7 MiB. Its manual click-to-ready mean was 6.15 ms (4.6–8.3). Task 733 paired idle averaged 310.6 ms including a deliberate wait, retained idle 7.0 ms and retained synthetic active 11.7 ms. Task 733's earlier 1747.9 MiB open reading used a different memory basis. Workloads, endpoints and PID cohorts differ.
- Verified setup open, close, installed reopen, pin and ordinary stacking, same-window activation, no periodic requests for over five seconds minimized and a fresh restore with memory and null CPU. Verified live rename, theme/language propagation, retained standby PID on promotion, subtotal rounding, tab switches, /help completion, process exit, main minimize, tray and shutdown. Normal provider behavior only. A synchronous WebView2 provider stall on the UI thread remains unverified.
- Chromium process-management.spec.mjs passed 5/5 including injected 2.4 s acquisition, next tick at 3 s, hidden and native suspension, repeated resume, stale rejection, failure recovery, zero vs unavailable and partial readings. Checked English/light and Korean/dark layouts, keyboard and pointer help, promotion focus and 500 × 400 scrolling during removal. Catalog checks passed 4/4 and 1289 keys. git diff --check passed.
- During convergence, replaced ineffective instrumentation of read-only invoke with transport observation. Fixed continued minimized requests, batched expansion loss, a nullable TypeScript ref and intermittent pin observation. Allowed subpixel scroll rounding and bounded peer stacking settlement. After the passing native run, removed two redundant console prints and checked probe syntax. No macOS runtime run.
- node tools/hub-native.mjs test --test-filter process_snapshot with the checkout Cargo cache passed six tests. One opt-in installed-Runner Rust case was ignored. The separate installed Hub run above exercised real sessions. The native delay case verified serialized sampling, stale generation rejection and retained callback admission across timeout and reopen with controlled dispatch.

## 5. User Verification Message
- Open Tools → Process Management and expand a Runner group. The table updates once a second while you work in the Hub. Hover or focus a summary heading for details and press Escape to dismiss. After restore, CPU needs a second observation before showing a rate.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"739","task_workload_id":"a3abb5f2c3944c87aad5e38edad267d4"}
<!-- TASK_END_RUNTIME_METADATA_END -->
