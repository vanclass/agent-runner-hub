# IssueRun Candidate Report

## Task Info
- Task Number: 448
- Task Title: Verify Quick Settings Target popover placement
- Task Title (KR): 퀵 설정 팝오버 방향 조정
- Summary: Added browser coverage for opening Target below an upper-half Quick Settings row in Single Entry and Runner tabs.
- Summary (KR): 단일 입력과 러너 탭에서 퀵 설정 행이 창의 위쪽 절반에 있을 때 대상 팝오버가 아래로 열리는지 브라우저 테스트로 확인했습니다.

## Work
- Plan — Extend the existing Single Entry and Runner cases to dismiss Target after the live layout checks, then reopen it while the composer is still tall. Verify the upper-half trigger position, below-trigger bounds and initial dialog focus in both views.
- Both cases now verify that Escape closes Target and restores trigger focus. They then reopen Target by clicking the trigger and verify initial dialog focus, below-trigger placement, and containment within the viewport before scrolling to the last project.
- The existing `docs/implementation_specs/runner_session_config.md` description still matches the verified behavior and retains its source and test routes. The AgentRunnerHub Project policy index routes information retrieval changes to its specialized policy. This correction concerns popup placement coverage.

## Validation
- Four focused cases passed in headless Chromium with synthetic Runner responses. Single Entry and Runner each passed the new Target reopening assertions and the existing checks for live composer and viewport movement, list scrolling, dismissal, and Model selection. The lower-row Model and shared composer alignment checks also passed.
- `git diff --check` passed. Native Hub window and user verification remain unverified.

## Review
- Worker verified the scoped test diff and the focused results against the retained finding `upper-half-target-open-observation-missing`. Independent Revision Review is pending. Runner owns Candidate staging, commit and publication.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-quick-settings-placement","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
