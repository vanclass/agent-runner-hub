# Session Report

## 1. Task Info
- Task Number: 408
- Task Title: Verify Reissue and Settle in the Windows Hub
- Task Title (KR): Windows Hub의 재발행 및 정산 검증
- Summary: Close WG4 acceptance with native Reissue and Settle evidence from the authenticated installed Runner.
- Summary (KR): 인증된 설치 Runner로 재발행과 정산을 실행하고 WG4 인수 검증 근거를 확보한다.

## 2. Work Plan
- Extend the Task 407 Windows workload-actions probe with canonical disposable candidates for Reissue and Settle.
- Drive both actions through Workload Management, verify their authoritative results and inspect native screenshots.
- Apply only corrections supported by observed failures, run focused checks, and verify disposal of the fixtures created for this task.

## 3. Work Summary
- Extended the Windows workload-actions probe to drive exact Reissue and Settle candidates through the main Hub and read their final authenticated Local Control receipts. The fixtures used one disposable registered Project and a local Git remote. The Task 407 Recover scenario remains separately selectable as `workload-recovery`.
- The Windows Settle banner displayed a bare worktree number. The banner now labels the returned Task number in English and Korean.
- Added a validation-only notification check before the probe can execute Settle. The `workload-reissue` selector allows independent Reissue validation on the installed Runner.

## 4. Validation Evidence
- **Reissue.** The installed Runner returned original `ir-178` and allocated `ir-179` on request 22. The final receipt reported `execution_outcome=not_started` with `ISSUE_RUN_ROLE_APP_SERVER_FAILED` and `ISSUE_RUN_ROLE_APP_SERVER_COMPATIBILITY_UNSUPPORTED`. Runner reported that it created no Interpreter Thread and delivered no Turn. The destination changed from Workspace to Project `HubActions0ecae4e361c2`, restored the historical model `unavailable-hubactions0ecae4e361c2` and high reasoning effort, and stayed in Issue Run mode. The fresh state froze Git revision `1703755d4709436a1d6327a59fd03b29591a5c20` of the disposable source, and the new evidence catalog bound its requirements reference to `ir-178`.
- **Settle.** The installed Runner selected Task 1, workload `hub-probe-0ecae4e361c24f70b275c03f96b67c09-long-workload-identity`, in Project `HubActions0ecae4e361c2`. Its final receipt returned `owner_status=SUCCESS`, `outcome=success` and `worktree_absent=true`. The local remote recorded revision `0f3401c890c79743857757224ea6165e253ae871`. The probe verified that the worktree path was absent and the refreshed inventory no longer offered the Task as eligible. The destination entered Task Run mode with its original bound Workspace Target `agent-workspace`.
- **Windows rendering.** The Black-theme native captures show distinct allocation and execution text for Reissue and a Settled status for Settle. I inspected the result hierarchy, alignment, spacing and diagnostic visibility at a 1060 × 700 CSS-pixel viewport. The capture checks found no horizontal overflow. The original pair is retained under `temp/workload-action-rendering-408/` as `408-reissue-settle-run.png` and `408-settle-result.png`. The shared Light, Black and resized layout evidence comes from Task 407.
- **Fixture disposal.** The combined run reached both final action assertions. Its aggregate failed during teardown when Runner's general cleanup scan rejected the fixture's initial reasoning snapshot shape. After the original fixture record was removed, the same scan reached a missing manifest in unrelated historical IssueRun `ir-174`. I corrected the fixture to use the canonical snapshot writer and exact fixture-owned cleanup. After the Hub exited, I verified and removed the disposable IssueRuns, Discussion source, retained cleanup receipt, Project registration, Task storage and local SCM fixture. The first setup attempt also hit a read-only Git object. Runner's existing native removal helper cleared it and verified disposal. The retained Task 407 fixture was outside these operations.
- **Notification and remaining visual check.** Successful Settle sent one completion notice through the installation's configured Telegram integration. I added the fixture guard after observing that side effect. The two focused Chromium renderer cases passed, including the newly labeled Task number. The Windows Settle capture predates the label correction. A post-correction installed-Runner capture remains unverified with Telegram delivery configured.
- **Final focused checks.** The frontend and Windows native builds passed. The final `workload-reissue` case recorded `outcome=passed`, an unforced Hub exit, listener release and successful fixture cleanup. In this separate fixture `HubActions91be67a79efc`, the same disposable numbering was allocated again and the authoritative execution outcome was still `not_started`. The case evidence is `temp/native-probe/4c4665c0-6251-4ab4-8505-fee63b42fd02/workload-reissue/evidence.json` and the capture is `temp/workload-action-rendering-408/408-reissue-result.png`. The redirected PowerShell invocation reported exit code 1 even though the probe summary listed two passes and zero failures. The case JSON independently records the assertions and cleanup.

## 5. User Verification Message
- Reissue displays the fresh IssueRun ID and its execution status. Settle displays the settled Task number, with the selected Project and final details in Workload Management. The combined native run's receipts and geometry are in `temp/native-probe/b3c87554-5001-4440-b136-e55e9856e271/workload-actions/evidence.json`.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"408","task_workload_id":"49787066d0974ae787474dcede554326"}
<!-- TASK_END_RUNTIME_METADATA_END -->
