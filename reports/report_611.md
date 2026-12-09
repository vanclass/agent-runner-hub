# Session Report

## 1. Task Info
- Task Number: 611
- Task Title: Detach and recover suspended work from the same Runner tab
- Task Title (KR): 러너 탭에서 일시 중단된 작업 분리 및 복구
- Summary: Keep the exact last detached Task Run or Issue Run recoverable from its Runner tab across restarts.
- Summary (KR): 분리된 마지막 작업 실행 또는 이슈 실행을 재시작 후에도 같은 러너 탭에서 복구합니다.

## 2. Work Plan
- Trace authenticated detach and recovery, workspace persistence, work allocation, and tab-menu actions.
- Retain the exact reference through release and use Runner-owned lifecycle evidence for explicit same-tab recovery. Preserve connected restoration and export.
- Extend renderer and Windows native coverage, execute focused validation, and update the affected implementation specifications.

## 3. Work Summary
- RunnerRecovery now keeps the exact detached reference in the tab's existing workspace record, independently of connected restoration. It writes detach intent before dispatch and reconciles receipt and observation ordering through authenticated Runner evidence.
- The Runner tab menu offers localized manual recovery after an exact observation confirms the detached workload is suspended, eligible, and available. Recovery uses the invoking connection and leaves Resume as a separate action.
- Shared verified allocation evidence supersedes the detached candidate. Drafts and rejected submissions preserve it. Recent Workload Export retains its own selection.
- Updated the Runner terminal specification and extended the renderer, Rust protocol, and Windows native probes.
- Checked the AgentRunnerHub project policy index and applied its Runner information retrieval policy.

## 4. Validation Evidence
- Windows WebView and installed Runner passed both `task-tab-detach` and `issue-tab-detach`. The cases verified exact release and Idle, manual recovery to suspended activity in the same Runner process, repeated release, retained export selection, and Idle with manual-only recovery after restarting Hub. The disposable fixtures seeded suspended workloads and the native cases kept Provider execution stopped.
  - [Task Run host evidence](../temp/native-probe/de0b339d-674d-4cd7-a7a8-d15bc320955e/task-tab-detach/evidence.json)
  - [Issue Run host evidence](../temp/native-probe/de0b339d-674d-4cd7-a7a8-d15bc320955e/issue-tab-detach/evidence.json)
- Headless Chromium passed 24 focused cases across detach, recovery, and recent export. A 15-case rerun verified the final submission guards, both receipt orders, uncertain recovery, draft and attachment retention, stale eligibility, failed workspace writes, and restart scheduling. Three exact reload cases verified detached, detaching, and recovering records. The explicit Resume dispatch was exercised with simulated transport.
- All 14 focused authenticated Rust recovery tests passed, including native generation fencing and exact wire identity. TypeScript and Vite production builds, English and Korean catalog tests, and patch integrity checks passed.

## 5. User Verification Message
- Right-click the tab for a suspended Task Run or Issue Run and choose **Detach Workload**. The Runner becomes Idle. Choose **Recover Last Workload** on the same tab to reconnect the exact suspended workload, then choose **Resume Work** when you want execution to continue. The manual recovery action is also available after restarting Hub when Runner still verifies the workload as eligible.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"611","task_workload_id":"f6537ab3525946cc813631a803527efd"}
<!-- TASK_END_RUNTIME_METADATA_END -->
