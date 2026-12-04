# IssueRun Candidate Report

## Task Info
- Task Number: 436
- Task Title: Prepare standby Runners and allocate them from the sidebar
- Task Title (KR): 예비 러너 준비 및 사이드바 탭 할당
- Summary: Sidebar Add now claims a compatible ready standby through the existing pool. Each click creates a distinct tab, with a fresh launch available when the pool has no eligible Runner.
- Summary (KR): 사이드바에서 러너 탭을 추가하면 준비된 호환 예비 러너를 사용합니다. 클릭마다 별도 탭이 생성되며, 사용 가능한 예비 러너가 없으면 새 러너를 실행합니다.

## Work
- Plan before implementation
  - Reuse the pool's synchronous transfer and the existing per-tab mode configuration for sidebar Add. Keep Single Entry delivery and native process ownership with their existing owners.
  - Verify startup readiness, transfer, fallback and replenishment in the focused fixtures and exercise the sidebar route in the installed Windows probe. Update the existing pool specification and index.
- Implementation
  - Routed sidebar Add through `RunnerSessions.allocate`. `RunnerPool` remains the owner of readiness, membership and atomic transfer. `RunnerSessions` publishes and places each new tab after that transfer, and `RunnerSession` retains the same native process and control connection.
  - Used the authenticated Run Mode and advertised configuration support for compatibility. The existing `RunnerNewTabConfig` flow applies requested modes and handles Target and Direct Root admission and per-tab diagnostics.
  - Preserved background preparation on installation verification and replenishment after a transfer, exit or loss of eligibility. The foreground fallback can launch while preparation is in flight.
  - Updated the pool specification, its index and the native probe usage guide. Applied the AgentRunnerHub project policy index and Runner Information Retrieval policy to the affected allocation and configuration path.

## Validation
- Installed Windows Runner with the Candidate Hub in a fresh application profile. `runner-pool` passed after the TypeScript/Vite build and ordinary native Cargo check. It observed assignable standby PTY 0, generation 1, before the first Add. The new tab used that same PTY and generation and accepted `/help`. PTY 1, generation 2, then became ready. Single Entry reused the released PTY 0 under a distinct tab identity. The fixture stopped its exact Hub process and released the loopback listener without forced teardown.
- Focused Chromium fixtures passed in batches of 34, 11 and 7. They covered overlapping clicks, incompatible-mode and pending-launch fallback, authenticated mode and Target checks, returned-session ownership, setup and catalog reservations, restart, installation invalidation, and recovery after launch failure, timeout, disconnection and exit.
- The early broader run timed out. Its fixture failures around launch ordering were corrected and the focused placement rerun passed. One concurrent fixture run failed during React startup before any Add action, and the isolated rerun passed. Three tray-exit fixture failures reproduced on the admitted baseline, where the fixture reported an unexpected `workload_management_settle` command.
- The shell policy rejected recursive cleanup of the ignored baseline comparison directory under `temp/worker-436-baseline`. The comparison logs were retained for Review.

## Review
- Worker checked the focused diff against the audited scope. Independent Review and the Candidate revision remain with Runner.
- User verification can start Hub with a usable Runner installation, check for a standby preparation event before clicking Add, then click the sidebar plus. The new tab should open the existing interactive Runner, and Hub history should show a new standby preparing in the background.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-178","work_group_id":"hub-standby-runner","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
