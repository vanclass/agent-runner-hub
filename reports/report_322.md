# IssueRun Candidate Report

## Task Info
- Task Number: 322
- Task Title: Application menu hover navigation
- Task Title (KR): 앱 메뉴 마우스 오버 탐색
- Summary: A mouse click opens a Hub header menu and enables hover switching between menus and submenu branches.
- Summary (KR): 허브 상단 메뉴를 마우스로 한 번 연 뒤 다른 메뉴나 하위 메뉴 위로 포인터를 옮겨 탐색할 수 있다.

## Work
- Plan. Extend the existing menu path with mouse navigation and keep preference writers and editor activation on their explicit selection paths. Preserve compact and keyboard navigation. Test movement across rendered menu boundaries in the focused preferences suite, then update the indexed specification.
- Implemented mouse-armed header navigation in `ApplicationMenu.tsx`. Submenus open beside their parent and remain reachable across their shared edge. A short dismissal delay gives the pointer time to cross the header gap. The existing menu path owns navigation and focus, and existing writer and dialog callbacks handle explicit activation.
- Kept click and directional-key navigation, including compact Menu drill-down, and protected active retention editing from hover changes. Updated `docs/implementation_specs/hub_preferences.md` with the observed behavior. The existing implementation-specification index already routes to that document and `tests/e2e/preferences.spec.mjs`. The AgentRunnerHub project policy index routes information retrieval separately.

## Validation
- `npm run test:e2e -- tests/e2e/preferences.spec.mjs tests/e2e/notification-sounds.spec.mjs` passed all 48 cases in headless Chromium. The four pointer cases covered English and Korean in Light and Black at 1280 and 626 pixels. They observed click-to-open, rendered trigger and submenu travel, sibling replacement, child and tree dismissal, stable preferences during hover, and explicit activation. Existing keyboard, preview, compact, outside-click and sound cases passed. The new Tab and Back case also verified focus fallback after resizing an open flyout to 360 pixels.
- The focused Runner allocation regression passed, preserving the explicit allocation edit during pending Hub initialization. The production build passed and emitted Vite's chunk-size warning.
- The first browser run recorded four pointer failures when straight-line paths crossed other menu controls. The geometry-aware paths in the final run crossed the rendered trigger gap and shared submenu edge through intermediate coordinates. Case-level results and the earlier attempt are retained in the Worker diagnostics.
- Checked the specification and its source/test links, the UTF-8 Korean text, and the Candidate diff for whitespace errors.

## Review
- To verify the behavior, click Runner, hover Allocation Policy, and move sideways into a choice. Move to View or Settings to switch menus, and move out of the menu area to dismiss it. Use the compact Menu button and directional keys to check the alternate paths.
- Candidate implementation and validation evidence are ready for independent Runner review.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-167","work_group_id":"wg-application-menu-hover","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
