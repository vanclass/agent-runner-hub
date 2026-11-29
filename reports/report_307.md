# Session Report

## 1. Task Info
- Task Number: 307
- Task Title: Validate Claude Direct Run through both Hub entries
- Task Title (KR): Hub의 두 진입점에서 Claude Direct Run 검증
- Summary: Verify Work start, successful completion, and submission settlement through the Runner tab and Single Entry using the configured Runner.
- Summary (KR): 구성된 Runner로 Runner 탭과 Single Entry에서 Work 시작, 성공 종료, 제출 상태 정리를 확인한다.

## 2. Work Plan
- Identify the configured Runner and its supported update path for the Workspace task 6283 correction.
- Reuse the native provider-work probe and ensure its evidence collection includes authenticated Work notifications or authoritative status responses.
- Submit one fresh Claude instruction per entry and record matching Work identity, start and terminal evidence, draft clearing, settled state, and preservation checks independently.

## 3. Work Summary
- The configured Runner checkout at `e2f1879b54959aec326d81517dc66f468539922d` includes Workspace correction `5cbb87d64`. The probe used the installed Python environment and the ordinary native Hub launch, which acquires execution code from the installed checkout for each new Runner process.
- Updated `tests/native/webdriver/provider-switch.mjs` to select the configured Claude test account for both cases and read Work from the mounted Hub's correlated attempt. That attempt merges authenticated Work notifications and authoritative replies. The probe checks one submission, a stable admitted Direct Work identity and positive start ID, terminal success, execution release, and an empty editable originating composer.
- Both cases stopped at the authenticated read-only configuration plan. The saved Direct working folder `D:/Codex/agent-workspace/runs/workloads/task-run/AgentRunnerHub/303/task-303` is missing. The supported Direct Root transaction persists any replacement into the shared preference. The native launch exposes no session-only override for this setting. The probe preserved the configured preference and no Hub production code was changed.

## 4. Validation Evidence
- Focused Windows run `npm run test:native:probe -- --case provider-work --runner-root D:/Codex/agent-workspace`. Frontend build, native probe build, and ordinary native library check passed. The combined native run exited 1 because both cases were blocked before submission.
- **Runner tab.** Authenticated Claude Direct configuration plan request `20`, PTY `0`, generation `1`, returned `DIRECT_WORKING_PATH_INVALID` with plan status `invalid`. No `work.submit` was sent. Work start, terminal success, and draft settlement remain unverified.
- **Single Entry.** Independent authenticated Claude Direct configuration plan request `16`, PTY `0`, generation `1`, returned `DIRECT_WORKING_PATH_INVALID` with plan status `invalid`. No `work.submit` was sent. Work start, terminal success, and draft settlement remain unverified.
- Both cases passed their preservation checks for the unrelated Runner's settings and zero unrelated submissions, and the shared Direct preference was byte-identical. Both owned native probes stopped normally and released their listeners. Per-case evidence was recorded under `temp/native-probe/7a46202f-a818-49ac-b0fb-feb76226f9c9/` in the task worktree.
- `node --check tests/native/webdriver/provider-switch.mjs` and `git diff --check` passed.

## 5. User Verification Message
- Set the configured Runner's Direct working folder to an existing stable directory through the supported `/run-mode` flow. Both Claude submission cases remain unverified until the focused `provider-work` probe runs with that prerequisite in place.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"307","task_workload_id":"cf2fdc6486a543aaa13ad44725ccd96b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
