# IssueRun Candidate Report

## Task Info
- Task Number: 452
- Task Title: Align Hub dropdowns with their active triggers
- Task Title (KR): 상단 메뉴 드롭다운 정렬
- Summary: Align desktop dropdowns with the active trigger and keep open panels within the window.
- Summary (KR): 상단 드롭다운을 활성 버튼에 맞추고 열린 패널이 창 안에 표시되도록 조정합니다.

## Work
### Plan

Measure the active trigger and the open panel or panel pair inside ApplicationMenu. Clamp the horizontal position to the viewport and preserve the compact layout and existing input handling. Extend focused menu checks and update the indexed Hub preferences specification after validation.

### Implementation

- Anchored normal-width panels to the active trigger. Placement recalculates when the active panel changes or the window resizes, and uses the combined width when a flyout is open.
- Kept the flyout beside the parent with a shared top edge and independent scrolling. The compact menu continues to use the viewport inset and single-panel navigation.
- Extended the Chromium preference tests and the nonactivating Windows WebView case. Updated `docs/implementation_specs/hub_preferences.md` under its existing index route to describe trigger anchoring and the constrained shift. The AgentRunnerHub project policy index has no additional leaf for menu placement.

## Validation

- `npm run build` passed TypeScript and the production Vite build.
- The 15 focused Chromium menu tests passed. They covered View and Settings alignment, pointer and keyboard switching, a left shift with an open flyout at 560 CSS pixels, flyout scrolling, and compact navigation at 400 CSS pixels. Existing hover, explicit activation, focus, and dismissal checks passed.
- The nonactivating Windows WebView2 `menu-presentation` case passed. At a 1000 CSS-pixel viewport, the measured left edges matched at 203.19 px for View and 249.11 px for Settings. All three sampled flyouts stayed adjacent and top-aligned with independent height and scrolling. The probe released its process and listener.
- Verified the specification index and source/test links, LF and UTF-8 integrity, and `git diff --check`.

## Review

For an optional visual check, open View in a wide Hub window and move the pointer to Settings. The dropdown should follow the active button. Narrow the window with a flyout open to see the pair move left, then open the compact Menu to check its keyboard navigation. The Candidate is ready for independent Review.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-184","work_group_id":"hub-application-menu-alignment","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
