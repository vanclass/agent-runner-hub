# Session Report

## 1. Task Info
- Task Number: 335
- Task Title: Preserve Runner crash evidence and require manual recovery
- Task Title (KR): Runner 충돌 증거 보존 및 수동 복구
- Summary: Keep failed Runner tabs inspectable, require an explicit recovery action, and clear obsolete recovery and saved-settings warnings.
- Summary (KR): 실패한 Runner 탭과 터미널 출력을 보존하고 명시적 복구를 지원하며 더 이상 필요하지 않은 경고를 정리한다.

## 2. Work Plan
- Trace Runner exits, replacement, saved recovery identity, and Quick Settings restoration.
- Keep the crashed terminal available and persist the manual recovery requirement. Reuse the existing Runner recovery operation from the terminal action.
- Update the affected implementation specifications and exercise focused regressions and the native Hub with a test-owned Runner process.

## 3. Work Summary
- `RunnerSessions` previously scheduled a replacement after a settled unexpected exit with eligible retained work. Replacing the session disposed its xterm buffer. The exit now retains the Failed tab, exit diagnostics, scrollback and saved context. The workspace restores that tab without launching a Runner. Recover uses the same replacement and authoritative recovery operations as global restart.
- `RunnerRecovery` previously used its operation outcome as the warning source. An unresolved reference could pin the warning even after unrelated work began. Warning visibility now follows confirmed recovery or authoritative subsequent admission. The recovery result, exact reference and existing uncertain-attempt protection remain independent. `HubLogCapture` records the failure outcome and sanitized code once.
- The lower saved-settings restoration notice was already absent from the local UI. `RunnerQuickConfig` could still leave restoration pending behind a protected reference. It now retires superseded restoration and rechecks applicability before apply, preventing delayed changes after subsequent work.
- Updated the existing terminal, session configuration and Hub log implementation specifications. The project specification index already routes to these owners. Reviewed the AgentRunnerHub project policy index and applied its Runner information retrieval policy to the recovery request path.

## 4. Validation Evidence
- The Windows Tauri probe used the normally configured Runner and a disposable Hub profile. A staging-only test hook terminated the exact Runner process using its native handle captured at launch. The initial Direct-mode setup was skipped because Runner's plan reported `DIRECT_WORKING_PATH_INVALID` and a persistent Root preference update. The probe instead used session-scoped IssueRun Discussion settings.
- The installed Runner admitted a disposable Discussion and displayed its recognizable marker in xterm. Termination produced exit code 1. The original session, marker and scrollback remained accessible after exit and after switching to Single Entry and back. The failed tab retained its recovery record and launch stayed disabled until Recover was clicked. A follow-up native observation confirmed the red X, disabled composer and Quick Settings, and 64 lines of scrollback after the tab switch.
- The first native Recover action opened a replacement and restored the Discussion context. Runner reported partial historical replay. The follow-up also restored a running tab. A separate Provider execution-start event before termination remains unverified. The first observation reached `instruction_admitted` and the follow-up timed out waiting for a start event with the workload marker.
- Focused Chromium checks passed for exact adoption, uncertain recovery, replacement launch failure, preserved crash output, reopening a failed tab, ordinary startup and global restart, sidebar state, and interruption notifications. The failed-recovery fixture kept the warning after submission, hid it on authoritative admission, retained the uncertain reference until newer authoritative evidence, and showed neither a recurring warning nor a delayed settings plan or apply after completion.
- TypeScript, English and Korean catalog validation, and source diff checks passed. Native evidence is retained in [the Discussion crash probe](../temp/native-probe/844d2e56-7b6d-487e-9176-4c0862f5c33a/owned-runner-abnormal-exit/evidence.json) and [the follow-up probe](../temp/native-probe/b9c521a3-248c-4353-ba67-a6b5e2404223/owned-runner-abnormal-exit/evidence.json).

## 5. User Verification Message
- A crashed Runner stays in its original tab with a red X and inspectable output. Select Recover in the terminal diagnostics to start a replacement. If recovery fails, Crash output opens the original buffer and exit diagnostics. The workspace remembers the manual recovery requirement across Hub restarts. The terminal buffer is available during the current Hub session.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"335","task_workload_id":"cb40298f8afb4ccbb068093405de3548"}
<!-- TASK_END_RUNTIME_METADATA_END -->
