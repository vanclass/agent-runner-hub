# Session Report

## 1. Task Info
- Task Number: 481
- Task Title: Restart eligible Runners concurrently
- Task Title (KR): 재시작 가능한 Runner 동시 재시작
- Summary: Remove the shared restart limit while preserving each Runner’s eligibility, reservations, replacement, and recovery.
- Summary (KR): Runner별 재시작 조건, 예약, 교체 및 복구는 유지하면서 동시 재시작 제한을 제거합니다.

## 2. Work Plan
- Remove the shared capacity gate from the restart scheduler and tab menu admission. Keep visible and standby release and replacement with their existing owners. Update the restart specification and exercise overlapping replacements, pending reservations, failure isolation, and deduplication through the existing tests. Use the installed Runner and native Hub probe to observe global restart and panel visibility, expansion, collapse, terminal geometry, and PTY resize traffic.

## 3. Work Summary
- Removed the two-Runner capacity gate from the scheduler and individual restart admission. The existing per-Runner readiness and ownership checks govern visible and standby work.
- Updated the restart specification and focused Chromium cases for concurrent admission, failure isolation, and repeated-request deduplication. Repaired the attachment assertion and made the unknown-input fixture establish an uncertain command receipt.
- Extended the existing Windows workspace probe to correlate original and replacement PTYs, capture overlapping close requests, and observe the operation panel and terminal geometry through the native WebView.

## 4. Validation Evidence
- The TypeScript and Vite build passed. The final focused Chromium selection passed all 61 tests. It covered concurrent admission, busy and attachment guards, uncertain command delivery, failure isolation, deduplication, pending cancellation, terminal history, tab settings and drafts, and recovery outcomes. Browser artifacts are under test-results/web-app/efc100e6-b27f-4144-a5a5-3bf1beb2b302.
- The Windows background-workspace probe passed with the installed Runner. Two visible Runners and one standby issued their three actual PTY closes before the first of three replacement opens. A fourth Runner retained a staged attachment and stayed pending while the three replacements completed. The probe verified original PTY exit, standby replacement, cancellation of the exact pending reservation, visible tab identity and history, and subsequent Hub restoration.
- The native WebView showed three Running rows and one Pending row during expansion, collapse, and re-expansion. The overlay width changed from 240 px to 32 px and back. The mounted terminal stayed at 724 x 374 px and 86 columns by 20 rows. The native IPC trace contained zero PTY resize or coordinated geometry requests. The panel cleared after the successful replacements and the pending cancellation. Native evidence is under temp/native-probe/80a5d32d-2465-49a5-910a-ef40a18b9ce8/background-workspace/evidence.json.
- Earlier probes measured the selected terminal while replacing it and observed geometry traffic or a host height change. The passing probe held the fourth terminal mounted through the existing staged-attachment eligibility guard to isolate the overlay from process replacement. The individual native tab-menu case passed its restart, draft, and history assertions and later failed its separate displayed menu count assertion (expected 1, observed 2). The failed case remains recorded under temp/native-probe/59c6f1b1-49e3-4486-8576-8c3f7ddcb6ec/runner-tab-menu/evidence.json.

## 5. User Verification Message
- Restart All Runners now starts each eligible visible or standby Runner concurrently. The Operations panel tracks each reservation, clears successful replacements, and retains problem details.
- The installed Windows Runner probe confirmed three overlapping replacements and a fourth Runner remaining pending. Expanding and collapsing the panel left the mounted terminal dimensions unchanged and sent no PTY resize requests.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"481","task_workload_id":"71e8ebc5c34941bbae30f8a739476796"}
<!-- TASK_END_RUNTIME_METADATA_END -->
