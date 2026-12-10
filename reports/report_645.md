# Session Report

## 1. Task Info
- Task Number: 645
- Task Title: Unify Hub Task settlement
- Task Title (KR): Hub Task 정리 경로 통합
- Summary: Share Workload Management selection and delivery across both Hub entry points and retire the matching detached Task after Runner confirms settlement.
- Summary (KR): Hub의 두 진입점에서 작업 이력 관리의 선택 및 전달 경로를 공유하고, Runner가 정리를 확인하면 해당 분리 Task 참조를 제거한다.

## 2. Work Plan
- Trace the Runner-issued candidate identity and correlated receipt through Workload Management, the originating tab, and RunnerRecovery.
- Use the retained origin for exact candidate discovery and open the existing settlement candidate view when Hub cannot select directly. Keep tab-initiated confirmation on the original terminal.
- Retire matching references through RunnerRecovery on immediate or late authoritative success, and remove the Hub slash-command fallback.
- Exercise the affected renderer paths and run focused Windows native settlement probes. Record results and any unavailable observations.

## 3. Work Summary
- Runner-tab Settle and Workload Management Force Publish dispatch the Runner-issued candidate through the same `RunnerWorkloadAction` path. Tab Settle uses the retained Project or Workspace and exact workload ID for direct selection. The existing candidate view handles cases where direct selection is unavailable and sends the selected candidate back to the original tab for terminal interaction.
- RunnerSessions forwards immediate and late authoritative settlement success to RunnerRecovery for matching references in the same installation. RunnerRecovery persists removal through the existing workspace save path. It also clears a matching saved recovery reference and prevents delayed detach or recovery failures from reinstating it. Failure, cancellation, and unresolved settlement outcomes preserve the detached reference.
- Removed the Hub `/settle` fallback and replaced its renderer test. The Runner CLI retains `/settle`. Finalize continues to use its original terminal and command path.
- Updated the existing settlement descriptions in `docs/implementation_specs/runner_terminals.md` and `docs/implementation_specs/workload_management.md`. The AgentRunnerHub Project Policy Index selected `runner_information_retrieval_policy.md` for the user-triggered discovery path.

## 4. Validation Evidence
- `npm run build` passed.
- Twelve focused Playwright cases passed. They covered exact selection after restore, the existing picker without a retained Project, originating-tab terminal cancellation, failure and retry, detached-reference removal from either entry point, same-number decoy isolation, late and lost receipts, workspace recovery from all three detach states, and the adjacent Finalize and Work History routes. A separate focused case passed for settlement arriving before a delayed detach receipt.
- The earlier, broader Playwright filter timed out. Two image-reference cases failed because the Model control remained enabled while their fixture held image registration. Those cases exercise the reference-admission and model-selection path without invoking settlement. The scoped rerun passed.
- The first Windows `workload-settlement-batch` attempt built and launched the owned Hub, then exceeded the seed command's two-minute limit before settlement. The probe cleaned up the disposable Project. The case now uses the existing five-minute settlement limit for its two Task starts, and the retry seeded both Tasks.
- The Windows batch retry reached each original `workload.settle` request and observed final receipts after local timeouts. Runner retained Task 1 at Worktree checkpoint with `task_repository_mutation_lock_failed` after timing out on the Project repository byte lock. Task 2's worktree was absent before teardown. The batch assertion failed on the retained outcome, and owned cleanup completed. The single-selection probe isolates the required success and terminal observations from batch lock contention.
- The first Windows single-selection run removed the selected worktree and preserved the unselected worktree before fixture cleanup. The probe stopped at a log selector that assumed a collapsible batch group. The fixture now handles both log layouts.
- The final Windows `workload-settlement-single` probe passed on the final build. Workload Management sent the exact `workload.settle` selection. The local timeout gave way to the original Runner receipt with `outcome: success` and `worktree_absent: true`. The native WebView terminal showed the completion message, the unselected Task worktree survived through teardown, and the fixture released its owned resources. Evidence is in `temp/native-probe/2e28f8c7-6bcb-4565-bfa1-5a09edf34d47/workload-settlement-single/evidence.json`.
- The native probe exercised Workload Management against the disposable Runner. Runner-tab selection, originating-terminal interaction, and detached-reference retirement from both entry points were verified with the renderer fixture. A separate native context-menu run was unavailable within the isolated probe scope.

## 5. User Verification Message
- Runner-tab Settle uses the retained Task identity when Hub can select it directly. Otherwise Workload Management opens its settlement candidate view and sends the selected Task to the originating terminal. Workload Management Force Publish uses the same Runner operation. Once Runner confirms settlement, the detached Task's Settle item disappears.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:2beb88d7a692803cd73c085ec412cf83838e1d8df8d51bab802c2a1b3ed28a79","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `src/hub/runnerTabWork.ts`
- Resolver outcome: RESOLVED
- Resulting revision: `2b004b3e82928e7c55f56bc913d17d6fe4638fa7`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:2beb88d7a692803cd73c085ec412cf83838e1d8df8d51bab802c2a1b3ed28a79","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"645","task_workload_id":"b875c804f34843ea821a6e8ac6beac96"}
<!-- TASK_END_RUNTIME_METADATA_END -->
