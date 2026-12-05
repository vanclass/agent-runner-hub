# IssueRun Candidate Report

## Task Info
- Task Number: 446
- Task Title: Fix Runner sidebar tab rebound on drop
- Task Title (KR): 러너 사이드바에서 탭을 아래로 옮길 때 튕김 수정
- Summary: Crossed Runner tabs settle into their committed slots when a same-list drag is released.
- Summary (KR): 같은 목록에서 러너 탭을 옮겨 놓으면 지나친 탭들이 튕기지 않고 새 위치에 자리 잡습니다.

## Work
- Capture the crossed rows by Runner ID before pointer release and across rendered frames. Compare the short Task Run drag with the five-tab example.
- Preserve visual continuity through the Sidebar's release handoff and verify order, insertion anchors and the affected drag regressions in Chromium.

The Sidebar now measures the visible peer positions immediately before committing a changed same-list drop. It clears drag feedback with the committed layout, cancels any lingering drag transform transitions, and animates only the remaining distance. Applying the committed layout and clearing React drag state together still allowed an in-flight CSS transform to affect the next measurement, so the handoff also clears that transition before measuring the destination. RunnerNavigation remains the authority for persisted presentation order.

## Validation
- `npm run build` passed. The managed Chromium batch had five passing cases and one cross-domain cursor failure that also reproduced on the unchanged baseline.
- The five-tab move produced `2, 3, 4, 5, 1`. The crossed rows were at their committed positions on the first release frame and stayed there. The shorter Task Run drag moved its crossed row from 270.22 px at release to 234 px, and the upward drag settled in the selected slot without a reversal.
- The focused checks also covered insertion-anchor reversal, persisted order and Runner identity, escape and pointer cancellation, no-op drops, reduced motion, and a successful cross-list pointer drop. The existing cross-domain cursor case observed `move` where it expected `not-allowed` while the fixture reported an owned execution, both on the Candidate and on the unchanged source. Its failure occurs before pointer release.

## Review
- In Task Run, drag the first of five tabs below the fifth, then try a one-slot downward drag and an upward drag. The intervening rows should settle once, and the released tab should land at the indicated slot.
- Validation used the shipped Hub renderer in headless Chromium with fixture Runner sessions. Independent Review is pending.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-183","work_group_id":"WG-RUNNER-SIDEBAR-REORDER","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
