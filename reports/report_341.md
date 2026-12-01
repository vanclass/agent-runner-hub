# Session Report

## 1. Task Info
- Task Number: 341
- Task Title: Preserve Runner control across TaskRun interruption
- Task Title (KR): TaskRun 중단 중 Runner 제어 연결 유지
- Summary: Diagnose request completion and preserve authenticated control through interruption, suspension, and Resume.
- Summary (KR): 요청 완료 경로를 진단하고 중단, 일시 정지, 재개 중에 인증된 제어 연결을 유지한다.

## 2. Work Plan
- Correlate the timeout with the Hub and Runner request owners, local evidence, and the downstream observation and instruction gates.
- Repair verified Hub behavior in the native control owner while preserving request identity, uncertain outcomes, and genuine disconnect handling.
- Exercise the failure and late response paths in focused tests, then attempt the same-tab sequence with the installed Runner and update the affected specifications.

## 3. Work Summary
- The supplied diagnostic came from the Windows worker's fatal completion-deadline branch. Workspace TaskRun 6315 recorded `/interrupt` at 01:07:26 UTC, suspension at 01:07:28, and Resume at 02:28:31. The Hub log recorded disconnection and one unknown command outcome at 02:29:30. Runner published interactive readiness at 02:33:19 and successful `/resume` at 02:33:20. This sequence identifies Resume as the expiring operation by timing and command outcome. The historical Hub log redacts control detail and does not retain the numeric request ID.
- Runner's `LocalControlChannel` accepts requests into the input queue and writes terminal results when the original request future settles. `InteractiveSessionController._route_foreground_request` finishes slash requests after their handlers return. The synchronous Resume handler can legitimately span the resumed execution. Before the fix, the Hub's FIFO head deadline ended the entire Windows pipe worker. `RunnerControl` retired the stopped connection and `RunnerSessions` consequently reported unknown activity and rejected input. Quick Settings lost its authenticated view.
- The native Hub now publishes `CONTROL_COMPLETION_TIMEOUT` for the affected request, retains its ID for a final receipt, and continues processing the same pipes and event coverage. Authenticated newer observations take precedence over late older views. Genuine pipe and protocol failures keep their existing disconnect path. The evidence supports a Hub-owned defect in deadline handling. The retained Runner record shows successful Resume and provides no evidence of a separate Runner response defect.
- Updated the Runner terminal and native automation specifications. Applied the AgentRunnerHub Project Policy Index and its Runner Information Retrieval Policy.

## 4. Validation Evidence
- Windows x86_64 MSVC native control module, 94 tests passed. The focused cases covered the scoped completion timeout, continued response processing, late exact-ID reconciliation, stale observation suppression, genuine disconnect classification, and preservation of uncertain outcomes without replay.
- The `control_handles` integration target passed 109 tests. Two opt-in cases then passed with the installed direct Python interpreter. Those cases exercised authenticated inherited Windows pipe handles, genuine EOF with an unconfirmed command, and continued control after an authenticated observation rejection.
- The installed-Runner probe uses the ordinary Workspace runtime at `D:/Codex/agent-workspace` and a background WebView2 Hub with isolated application data. The first fixture was removed by its owner before work admission. An authenticated configuration plan confirmed `CONFIG_TARGET_INVALID`. Registered `HubControlProbe341` through Runner Project Management for this test, with a task-owned local SVN repository.
- The installed probe observed the original Work request 12 and interrupt request 13. It held suspension for at least 65 seconds. Resume request 14 then exceeded the existing deadline and reported `CONTROL_COMPLETION_TIMEOUT` while the same connection remained ready and delivered current observations. The mounted sidebar transitioned from Running to Suspended and back to Running. The Quick Settings account, model, effort and target matched the authenticated observation at each checkpoint.
- The first completed fixture TaskRun returned an accepted receipt for Resume request 14 and published a successful Work result. Runner released the target at completion. The probe's initial assertion expected the earlier target to remain selected, so it stopped before the follow-up. The revised probe expects Runner's cleared target and supplies an explicit Target header with the following instruction.
- A separate repeat received Runner's `DISPATCH_FAILED` receipt for an interrupt sent at the first work-start observation. The channel remained ready. Runner's `InteractiveSessionController._consume_local_control` uses that code for dispatch exceptions. The retained evidence does not identify the underlying exception. The probe now waits for authoritative Active work and reports any rejected interrupt without replay.
- The revised `task-interrupt-resume` case passed. Authenticated `runner_observe` snapshots stayed ready with current event coverage on PTY session `1` and generation `2`. The mounted sidebar and Quick Settings were checked independently. The sidebar showed Running, Suspended, Running after the timeout, and Idle after settlement. Quick Settings retained the verified account, model and effort. Its target tracked Runner's binding and its later release.
- In the same tab `e8dbee1a-afdc-4c45-a9ba-fb21ff740502`, request 14 received its late accepted completion and the original Work request 12 finished successfully. Follow-up request 17 was separately admitted and finished successfully on the original session and generation. The native probe emitted `passed` and released its resources. Evidence is in `temp/native-probe/595ec230-2118-43e5-914f-6be7e7588de2/task-interrupt-resume/evidence.json`. The disposable Project registration was detached afterward.

## 5. User Verification Message
- The installed Windows Runner completed the interruption and Resume sequence and then completed a new instruction in the same tab. The probe independently checked the sidebar, Quick Settings, authenticated control, and both Work outcomes. Runner stayed on the original process and control connection through the entire sequence.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"341","task_workload_id":"fc33dfc6d90843f0bb9e1484499c58bb"}
<!-- TASK_END_RUNTIME_METADATA_END -->
