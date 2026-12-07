# Session Report

## 1. Task Info
- Task Number: 550
- Task Title: Use settled Work for SubagentRun interruption notifications
- Task Title (KR): SubagentRun 중단 알림에 확정된 Work 결과 사용
- Summary: Classify SubagentRun interruptions from authoritative invocation Work settlement and preserve scoped user attention.
- Summary (KR): 호출별로 확정된 Work 결과를 기준으로 SubagentRun 중단을 판단하고 사용자 조치 알림을 유지한다.

## 2. Work Plan
- Trace the Task 6606 Work settlement through Hub reconciliation and remove the session-readiness inference from the notification path.
- Preserve invocation-level deduplication, output-correction and recovery attention, and existing popup and sound dispatch.
- Update the affected specifications and run focused Hub regressions. Reuse retained Runner-native evidence and check the available Hub-native acceptance path.

## 3. Work Summary
- HubWorkNotifications now uses confirmed terminal Work for SubagentRun outcomes. The existing Work merge and notification dispatch use the durable Run ID and exact invocation ID to deliver one interruption notification per invocation, including after continuation.
- The Hub observation projection keeps invocation-bound output-correction attention. Reusable session readiness and generic process or recovery heuristics no longer classify SubagentRun interruptions. Confirmed failed Work, recovery requests, and independent popup and sound preferences retain their existing delivery paths.
- Updated the existing specifications in `docs/implementation_specs/hub_preferences.md` and `docs/implementation_specs/runner_terminals.md`. Their existing index routes still point to the relevant source and tests. Runner source was outside the edit scope.

## 4. Validation Evidence
- Three focused Chromium tests passed in `tests/e2e/runners.spec.mjs`. The SubagentRun fixture checked configured popup and sound dispatch, repeated pushed and reconciled records, a second interrupted invocation delivered via reconciliation, incomplete and unknown outcomes, reusable readiness, scoped output correction, and confirmed failure. The adjacent tests checked TaskRun interruption, recovery and user requests, and independent notification settings. TypeScript checking and `git diff --check` passed.
- Reused Workspace Task 6606's authenticated Claude Windows evidence for interruption, continuation and a second interruption. Its distinct Work rows agreed across `work.changed`, `work.list`, and `work.observe`.
- The existing native `subagent-run` probe returned `BlockedPrerequisite` during readiness because its role selection surface was retired. Native Hub popup rendering and sound playback for an actual SubagentRun interruption remain unverified. The browser regression observed dispatch through the fixture transport.

## 5. User Verification Message
- An interrupted SubagentRun invocation is eligible for one configured Work Interrupted popup and sound. A later interrupted continuation has its own notification. Output correction still uses User Request. The native Hub observation remains pending a supported SubagentRun probe.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"550","task_workload_id":"d685e4eaf45647128f89925cfd2735d7"}
<!-- TASK_END_RUNTIME_METADATA_END -->
