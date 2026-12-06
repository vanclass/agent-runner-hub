# Session Report

## 1. Task Info
- Task Number: 483
- Task Title: Terminate the Runner when its tab closes
- Task Title (KR): 탭을 닫을 때 소유 Runner 종료
- Summary: Route closed tabs through owned process termination and limit standby allocation to independently prepared Runners.
- Summary (KR): 탭을 닫으면 소유 프로세스를 종료하고, 독립적으로 준비된 Runner만 대기 풀에서 할당합니다.

## 2. Work Plan
- Trace close, standby allocation, failed promotion cleanup, and restart ownership before removing the closed-tab reuse path.
- Update affected consumers, localized messages, and implementation specifications.
- Exercise focused renderer cases and the installed-Runner native probe for the changed lifecycle.

## 3. Work Summary
- `RunnerSessions.close()` commits tab removal and sends the exact session to owned termination. The existing `RunnerPool` cleanup states retain failed termination for retry and also handle failed promotion. `RunnerProcess` and the native PTY registry remain the process owners.
- Standby allocation now uses independently prepared Runners. Removed the closed-tab requalification, allocation priority, and presentation resets. Kept standby restart checks and the existing independent restart scheduler. Restart verification now resolves a removed reservation when tab ownership disappears mid-check.
- Updated English and Korean close messages and the existing Runner terminal, session configuration, and Workload Management specifications. Reconciled the renderer and installed-Runner tests. The Workload Management probe now locates the tab actually allocated by the action, and its Settle case uses the installed Runner's Task Run startup context.
- The AgentRunnerHub project policy index selected its Runner information retrieval policy for removal of the close-only recovery request. Closing a tab issues no additional eligibility request.

## 4. Validation Evidence
- TypeScript compilation and English/Korean catalog validation passed.
- The installed-Runner Windows `runner-pool` probe passed. Sidebar Add promoted PTY `0` and a read-only `/help` completed on that PTY. After verified idle tab removal, native observation confirmed PTY `0` had exited. Single Entry assigned independently prepared PTY `1` under a different tab ID, with the same standby control generation. Evidence is in `temp/native-probe/fa639fb0-f0f0-49be-b0a8-4bdf4c412c6f/runner-pool/evidence.json`.
- The focused Chromium run passed 23 cases. A targeted rerun passed the three affected cases after updating the unresolved-work message assertion, dropping the obsolete prior-tab receipt assertion, and accounting for standby replenishment after allocation. The 26 passing cases cover idle close, independent standby and fresh fallback, failed promotion, retry on the retained process, selected-tab and persistence behavior, and restart overlap during verification, native close, and replacement.
- The first Chromium attempt timed out during startup. The subsequent run used a larger command-level suite timeout with the same project fixture.
- The unchanged Work admission assertion in `work-discovery.spec.mjs` failed identically on the candidate and an isolated copy of the original revision. Both recorded one submission where the assertion expected zero. This case exercises Work admission without tab close or standby allocation and remains outside the repair scope.
- The reconciled native Workload Management and background workspace fixtures passed syntax checks. Their broader acceptance runs were outside the focused validation.

## 5. User Verification Message
- Windows validation confirmed that closing an idle tab stopped its exact Runner process. Single Entry then used a separately prepared standby. Renderer tests verified confirmation and cancellation, cleanup retry, and closing during restart.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"483","task_workload_id":"34e72ae6a1604521a4fa19a4960b0d4a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
