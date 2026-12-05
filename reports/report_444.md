# IssueRun Candidate Report

## Task Info
- Task Number: 444
- Task Title: Place Runner Tabs by Execution Mode
- Task Title (KR): 러너 탭의 실행 모드별 배치 수정
- Summary: Place IssueRun Recover and Reissue destinations under Issue Run and confirm affinity from the exact operation receipt.
- Summary (KR): 이슈런 복구 및 재발행 대상 탭을 Issue Run에 표시하고, 해당 작업의 인증된 결과로 탭의 모드 배치를 확정한다.

## Work
- Plan before implementation: Trace allocation through fresh and promoted sessions. Reuse provisional navigation placement for exact Workload Management destinations, then reconcile affinity from the owning receipt. Extend renderer and Windows checks and update the existing specifications.
- RunnerSessions installs provisional placement at the shared publication boundary, including standby promotion. RunnerNavigation owns projection and affinity. The tab UUID and assignment reservation guard asynchronous settlement.
- RunnerWorkloadAction derives placement from the exact delivery and verifies receipt ownership by request, operation, connection, generation and candidate. A matching adoption or distinct Reissue allocation can confirm affinity. Cancellation and unresolved outcomes remove provisional placement. Execution history continues to require a confirmed work start.
- Reused the existing in-memory provisional placement instead of storing another affinity or inferring a destination from Quick Settings. Reviewed the AgentRunnerHub project policy index and applied its Runner Information Retrieval policy to the existing request path.
- Updated the Runner Navigation specification and the Workload Management cross-reference and extended the existing Chromium and Windows cases.

## Validation
- The TypeScript and Vite build passed. The final focused Chromium batch passed all 46 checks, including Add, Single Entry, visible-tab reuse, unified navigation, stored metadata and fallback, and Workload Management Settle.
- The Chromium Workload Management cases exercised fresh and promoted Recover, prior Task Run affinity, a delayed receipt, a competing tab and superseded session, cancellation, failure, unverified results and Reissue allocation with `not_started` execution. The Recover cases verified that the selected tab matched the receipt owner and that no work submission or execution-history entry was created.
- An earlier broad Chromium filter also reached unrelated composer viewport, local preview and attachment scrolling tests. It recorded three failures and ended at the suite timeout. The focused run covered the placement and affected navigation contracts.
- The Windows Tauri Candidate built successfully. The installed-Runner IssueRun Recover case placed the selected tab under Issue Run, matched its accepted adoption to the original disposable IssueRun, and observed no work submission or live execution. The separate Direct recovery case passed.
- The installed-Runner Reissue case matched the new tab under Issue Run to the exact destination connection and verified distinct original and newly allocated IssueRun IDs. The result displayed `not_started` execution independently.
- The Reissue behavior assertions passed. Its native aggregate failed during fixture cleanup because the helper passed an obsolete argument. The corrected cleanup removed the exact disposable allocation, discussion source and Project fixture. Earlier native attempts stopped before submission because the Workload Management controls had yet to render. The fixture now waits for those controls.
- Verified UTF-8 and LF preservation, unchanged Korean source text, scoped specification links, and the protected report identity.

## Review
- Worker review checked publication order, reservation ownership and result attribution. The Candidate and retained evidence are ready for independent Runner review.
- To verify the visible result, switch to by-mode navigation and use Workload Management to Recover or Reissue an eligible disposable IssueRun. The new destination appears under Issue Run. Recover selects the adopted tab, and Reissue displays the newly allocated ID and its execution status.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-179","work_group_id":"hub-runner-tab-mode-placement","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
