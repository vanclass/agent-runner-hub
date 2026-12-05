# IssueRun Candidate Report

## Task Info
- Task Number: 448
- Task Title: Adjust Quick Settings popover direction
- Task Title (KR): 퀵 설정 팝오버 방향 조정
- Summary: Quick Settings popovers open below a row in the upper half of the window and above a row in the lower half.
- Summary (KR): 퀵 설정 행이 창의 위쪽 절반에 있으면 팝오버가 아래로, 아래쪽 절반에 있으면 위로 열립니다.

## Work
- Plan: Update the shared placement calculation and its layout lifecycle. Exercise both Quick Settings entry points and reconcile the indexed session configuration specification.
- The shared Quick Settings component measures the trigger against the window midpoint and applies the height limit on the chosen side. The open panel follows resizing in the workspace layout as well as window resize and scroll.
- Extended the focused browser checks with a paginated Target catalog and placement checks for the Target and Model panels. Configuration selection and dismiss handling use their existing paths.
- Specification decision: Updated `docs/implementation_specs/runner_session_config.md`. The existing index entry still routes to `src/hub/RunnerQuickSettings.tsx` and `tests/e2e/runner-quick-settings.mjs`. The AgentRunnerHub Project policy index was checked. Its information retrieval policy does not govern this layout change.

## Validation
- `npm run build` passed.
- Four focused Chromium cases passed in the Candidate's existing browser harness with synthetic Runner responses. Single Entry and Runner each exercised lower-row upward placement, live composer and viewport movement across the midpoint, actual Target and Model bounds, scrolling to the last Target, Escape and focus restoration, outside dismissal, and Model selection. The existing lower-row and shared composer alignment checks also passed.
- Native Hub window verification was not run. The placement checks exercised the shared frontend in headless Chromium. No user verification was recorded.

## Review
- Worker checked the scoped diff, specification routes, and focused results. Independent Revision Review is pending. Runner owns Candidate staging, commit and publication.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-quick-settings-placement","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
