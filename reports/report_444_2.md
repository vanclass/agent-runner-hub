# IssueRun Candidate Report

## Task Info
- Task Number: 444
- Task Title: Verify Runner tab placement by execution mode
- Task Title (KR): 러너 탭의 실행 모드별 배치 수정
- Summary: Verify Recover affinity replacement and domain-local Add placement on fresh and promoted standby paths.
- Summary (KR): 새 세션과 대기 세션 승격 경로에서 복구 시 실행 모드 분류 갱신과 도메인별 추가 시 탭 배치를 검증합니다.

## Work
- Plan. Extend the existing Chromium navigation suite to hold the Recover receipt and the sidebar Add configuration request. Check the exact destination UUID and its affinity before and after settlement, with separate assertions for fresh allocation and standby promotion. Reuse applicable native evidence by matching its source and runtime conditions.
- Corrected review finding `runner-placement-observation-coverage` in `tests/e2e/runner-navigation.mjs`. Recover now requires Task Run affinity on the exact destination before releasing the receipt and verifies replacement on that UUID afterward. The sidebar tests click the Issue Run plus, hold the configuration plan, verify the new row and its native session identity, and let the plan settle.
- The existing Runner navigation specification and Workload Management handoff continue to describe the exercised behavior. The registered Project implementation index already links to the affected test, so its evidence route remains current.

## Validation
- The focused Candidate Chromium run passed 20 checks. The fresh and promoted Recover cases observed Task Run affinity before the matching receipt and Issue Run affinity afterward. Both Add paths displayed the new UUID under Issue Run while the plan was pending. The fresh case used a new native session, and the promotion case used the prepared standby. Both settled to Issue Run without a work submission.
- The same run exercised cancelled, failed, unverified and superseded operations, exact Reissue allocation with `not_started`, Settle delivery, Single Entry assignment and visible reuse, and unified/by-mode workspace restore.
- Retained isolated Windows evidence applies to the unchanged native probe and product source. It records adoption of the original IssueRun and a distinct Reissue allocation with `not_started`. The original Reissue aggregate records a teardown failure. Its separate cleanup evidence records successful removal of the disposable fixture and allocation. The Windows probes were reused for this correction.

## Review
- For a manual spot check, open the by-mode sidebar and use the Issue Run plus. The newly selected row appears under Issue Run during setup. In Workload Management, recover an eligible IssueRun and confirm the adopted tab appears under Issue Run and remains available for explicit user interaction.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-179","work_group_id":"hub-runner-tab-mode-placement","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
