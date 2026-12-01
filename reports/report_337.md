# Session Report

## 1. Task Info
- Task Number: 337
- Task Title: Repair Hub crash recovery intent and diagnostics
- Task Title (KR): Hub 충돌 복구 상태 및 진단 수정
- Summary: Restore normal startup after subsequent work admission and recovery reconciliation, and preserve the latest crash output and current warnings.
- Summary (KR): 후속 작업 승인과 복구 상태 확인 후 일반 시작을 복원하고 최신 충돌 출력과 현재 경고를 보존한다.

## 2. Work Plan
- Trace Work admission, recovery context persistence, and terminal ownership across failed replacement attempts.
- Retire obsolete manual recovery intent after verified reconciliation and preserve unresolved historical references.
- Scope warning retirement to the earlier attempt and keep the most recent crash output through retries.
- Extend focused recovery tests and update the affected implementation specification.

## 3. Work Summary
- RunnerSessions restores launch-on-open after a usable replacement receives authoritative admission of subsequent Work and RunnerRecovery saves a verified connected context that supersedes or releases the historical reference. Unresolved references and failed tabs retain explicit recovery.
- A second crash makes its own terminal the retained evidence for the next recovery attempt. The session owner disposes of the superseded terminal.
- Work admission retires the earlier recovery warnings while preserving the recorded outcome. Later failures remain visible, including failures with a repeated code. The settings-restoration cleanup still runs.
- Updated the existing Runner terminal specification in `docs/implementation_specs/runner_terminals.md` and extended `tests/e2e/runner-auto-recovery.mjs` and `tests/e2e/recovery-lifecycle.spec.mjs`. The specification index continues to route to the same owner.

## 4. Validation Evidence
- TypeScript and source diff checks passed. The focused Chromium batch passed 17 checks covering crash recovery, historical reference protection, current warnings, persistence, settings restoration, and global restart. The targeted rerun passed with the additional assertion that observing the original reference after new admission still preserves explicit recovery.
- The browser fixture exercised the production Hub flow with simulated Runner responses. Existing Windows native crash-retention evidence in [report 335](report_335.md) covers the unchanged PTY and scrollback mechanics. Native crash validation was reused within that scope. A distinct Provider execution-start event remains outside the evidence for this task.

## 5. User Verification Message
- A usable replacement reopens normally after admitting new work and reconciling recovery context. A tab with unresolved recovery still offers Recover. After another crash, Crash output shows the latest crash through a failed retry.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"337","task_workload_id":"1bf0bc5de0e0491d895ea464e697080b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
