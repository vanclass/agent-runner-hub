# Session Report

## 1. Task Info
- Task Number: 703
- Task Title: Reevaluate Runner eligibility on repeated Restart All requests
- Task Title (KR): 전체 재시작 재요청 시 Runner별 재시작 가능 여부 재평가
- Summary: Let settled targets restart again while preserving active reservations, Work and operation history.
- Summary (KR): 완료된 대상은 다시 재시작할 수 있도록 하고 기존 예약과 실행 중인 작업 및 작업 이력을 보호한다.

## 2. Work Plan
- Trace the Hub menu, restart queue and panel grouping. Reproduce the exclusion with one settled target and one reservation.
- Restrict duplicate suppression to outstanding operations, keep separate results and update affected specifications and tests.
- Exercise focused restart cases and repeat the menu action in an isolated native Hub. Record observed outcomes and remaining limits.

## 3. Work Summary
- RunnerSessionRestarts.restartAll() already enumerated current sessions and pool targets. While any item remained pending or running, RunnerRestarts.request() used additionalOnly to exclude every non-cancelled historical ID, including successes and failures.
- Updated src/hub/RunnerRestarts.ts to reserve IDs only for items still holding a target and deduplicate within each submission. The global flag now only assigns request identity. Existing readiness, warnings, confirmation, process cleanup, restoration and independent execution remain with their original owners.
- Reviewed src/hub/RunnerRestartOperations.ts. Batch and slot identify attempts, and global request IDs group only new admissions. Appending retries preserves previous diagnostics and group progress without a panel change.
- Updated the existing Global Runner restart and Hub operation panel sections in docs/implementation_specs/runner_terminals.md and linked the repeated-request case in docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md. Extended tests/e2e/runner-restarts.spec.mjs and registered the Windows case from tests/native/webdriver/issue-sidebar-lifecycle.mjs in tools/native-probe/hub.mjs.
- Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. The queue reuses current observations and adds no retrieval or scheduling subsystem.

## 4. Validation Evidence
- Before the fix, the Chromium mixed-batch regression observed a success and two pending reservations. After cancelling one and requesting again, the cancelled target returned but the already restarted Runner with new Work received no reservation. Four items appeared instead of five.
- Focused npm run test:e2e runs against runner-restarts.spec.mjs passed in groups of three and seven. Simulated transport covered new Work without a close, pending and running deduplication, new and cancelled targets, cleanup failure and unconfirmed termination retries under confirmation, independent settlement, individual cancellation, retained logs, group counts and distinct results.
- An earlier combined run hit the suite timeout and a test expected raw native text in the queue. The queue stores restart.cleanupFailed. A subsequent retry waited for the uncertainty warning. The final checks answer that warning, verify successful retry and compare the previous result unchanged. The panel fixture also checks the original failure text after readmission.
- Windows native PASS with npm run test:native:probe -- --case restart-all-again --producer-source D:/Codex/agent-workspace. The current TypeScript/Vite and native builds and library check passed. Background WebView2 automation clicked the actual Runner menu twice in a dedicated Hub with isolated Runner processes and a scripted App Server peer.
- The same visible tab moved from PTY 2 to 4 to 5 with authenticated successors and confirmed prior exits. The same IssueRun remained running with one pending reservation. The first group stayed at 2 / 3 while the second advanced from 1 / 2 to 2 / 2. Each group retained its own unconfirmed standby result. The test cancelled the original reservation and verified no remaining active operations.
- Evidence in temp/native-probe/268481d9-28db-42a8-a51c-efdd999a2c87/restart-all-again/evidence.json confirms normal exit and resource release. Standby success was not observed. The first IssueRun check assumed every other member would succeed. The final probe checks actual tab replacements independently and records member outcomes.
- Earlier attachment-based probes failed. A terminal geometry comparison saw 13 rows instead of 15, and a separate attempt could not retain a pending group. Staged attachments can transfer to replacements. The original geometry check was preserved and remains unresolved outside the admission change. The final case uses live execution to establish the pending state.
- git diff --check passed. Verified LF and UTF-8 preservation and reviewed the changed admission branch against settlement and panel identity.

## 5. User Verification Message
- Restart all Runners now reevaluates settled tabs while keeping existing reservations and replacements single-instance. The Windows menu test verified two replacements on one tab during uninterrupted Work on another. Retry confirmation and new Work after a restart were exercised with simulated transport. The native standby results were unconfirmed and the separate terminal geometry check remains unresolved.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:097401dae052b356223fdeadcc75da8882a3676495be268d988a2b1d590ad57a","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `tests/native/webdriver/issue-sidebar-lifecycle.mjs`
- Resolver outcome: RESOLVED
- Resulting revision: `44b8e3f6e77b142f5d592e470369f141a583d2b2`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:097401dae052b356223fdeadcc75da8882a3676495be268d988a2b1d590ad57a","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"703","task_workload_id":"0c6285d0150e4087a55f38ba981af491"}
<!-- TASK_END_RUNTIME_METADATA_END -->
