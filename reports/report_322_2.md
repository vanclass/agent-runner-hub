# IssueRun Candidate Report

## Task Info
- Task Number: 322
- Task Title: Correct application menu pointer navigation
- Task Title (KR): 앱 메뉴 마우스 오버 탐색
- Summary: Kept flyouts open across the parent panel’s padding and protected the notification sound selector and its preview when the mouse leaves the window.
- Summary (KR): 마우스가 상위 메뉴의 여백을 지나도 하위 메뉴가 열린 상태로 유지되고, 창 밖으로 나가도 알림 소리 선택 창과 미리 듣기가 유지되도록 수정했습니다.

## Work

### Plan

- Exercise a pointer landing in the parent panel’s padding before crossing into the flyout.
- Exercise pointer exit while a notification sound selector is open through each menu path.
- Repair both paths in the application menu, then rerun the focused browser cases and review the indexed preferences specification.

### Result

- Kept the active flyout open over the strip between its row and the child panel. Movement onto a sibling or elsewhere in the parent still replaces or closes the child.
- Suspended automatic pointer dismissal while a native dialog is open inside the menu, including when a pending dismissal timer fires. The selector still handles its own dismissal, preview cleanup, and return focus.
- Added both regressions to the existing browser fixtures. Updated `docs/implementation_specs/hub_preferences.md` in place and checked its routes from `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md` to the menu implementation and both browser suites.
- Addressed findings `submenu-closes-at-parent-padding`, `browser-path-skips-parent-padding`, and `pointer-leave-dismisses-active-sound-selector` from review `b9f3f257f61bddacf45946c32b5f267ff8073e5cf226137a7494e9becd0fb3f8`.

## Validation

- Before the fix, the Allocation Policy flyout closed at a measured padding coordinate, and the sound selector closed after a trusted mouse exit in both hover and click navigation.
- After the fix, all 50 preferences and notification-sound Chromium cases passed. Four locale/theme cases measured the parent padding before entering the flyout and verified that a choice was reachable. The two selector cases kept focus and preview active after pointer exit, then restored focus to the sound category on Escape without saving.
- The separate allocation persistence regression passed. The TypeScript and Vite build passed with a chunk-size warning. The indexed specification routes and UTF-8 line endings were checked, and the original Korean tuning comment was preserved byte-for-byte.

## Review

- The Chromium fixture covered rendered pointer travel, modal dismissal, and focus. Native WebView and physical audio were outside this run. These observations are ready for independent Review, with no user action required for the assigned browser checks.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-167","work_group_id":"wg-application-menu-hover","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
