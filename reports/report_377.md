# Session Report

## 1. Task Info
- Task Number: 377
- Task Title: Align cross-domain Runner tab drops with displayed insertion spaces
- Task Title (KR): Runner 탭의 도메인 간 드롭 위치와 삽입 공간 일치
- Summary: Correct sidebar drag hit testing so the displayed insertion space and displaced domain positions agree with the committed destination.
- Summary (KR): 사이드바 드래그 판정을 수정해 화면의 삽입 공간 및 이동한 도메인 위치가 실제 드롭 결과와 일치하도록 한다.

## 2. Work Plan
- Trace the sidebar geometry and drop dispatch, then reproduce both mismatches in the focused navigation fixture.
- Align hit testing with displayed displacement and validate movement, release, and existing cancellation, eligibility, and configuration behavior.
- Update the navigation specification and attempt Windows Tauri visual and mouse verification using the installed Runner. Record fixture and Windows host evidence independently.

## 3. Work Summary
- Reproduced the mismatch between `hitDrop`, which used the original list bounds, and `listDisplacement`, which expands the destination list and shifts later domains down.
- Hit testing now uses the current list rectangle and the same settled cross-domain row offsets as the insertion presentation. Release at the last resolved point keeps the indicated anchor. A changed release point uses the displayed geometry, and dispatch still checks the captured layout and current eligibility.
- Updated the navigation specification and extended the existing Chromium navigation tests to cover both geometry defects through release and confirmed placement.

## 4. Validation Evidence
- **Chromium fixture, before fix:** The Task Run marker was absent at the upper half of its displaced row, and the Pure Direct Run marker disappeared when the pointer moved near the bottom of the displayed append slot beyond the original list bounds. Both failures were retained in the [before-fix Playwright report](../test-results/web-app/5326811b-9d84-46e4-a84c-b3d191cf3003/report/index.html).
- **Chromium fixture, after fix:** The two focused tests passed with one worker. Small horizontal moves preserved the indicated Task Run prepend anchor and the Pure Direct Run end slot. Release and simulated authenticated configuration confirmation committed the indicated UUID orders. The suite retained same-list ordering, preview and row displacement, ineligible drops, Escape, blur, lost capture, pointer cancellation and changed-membership coverage. Screenshots `navigation-displaced-domain` and `navigation-expanded-end-slot` are in the [after-fix Playwright report](../test-results/web-app/87f0bfbc-1498-4d81-9589-7ea6c58b3e12/report/index.html). An earlier two-worker run passed the cross-domain case and failed the same-list preview-position assertion. Both passed in the serial rerun.
- `git diff --check` passed. Modified source and specification files retain LF line endings and UTF-8 without BOM. Existing Korean test text is byte-identical.
- **Windows Tauri visual:** The [language presentation probe](../temp/native-probe/0db748e9-bd85-4b54-af1a-ded4f4852648/language-presentation/evidence.json) captured the [displayed WebView2 renderer](../temp/native-probe/0db748e9-bd85-4b54-af1a-ded4f4852648/language-presentation/renderer.png) without activating the window. The installed-Runner [background workspace probe](../temp/native-probe/0db748e9-bd85-4b54-af1a-ded4f4852648/background-workspace/evidence.json) reached and verified its renderer-driven reorder before a later Runner restart failed to deliver a v1 control hello. Both probes exited cleanly.
- **Windows physical mouse, same list:** An owned WebView2 window with the configured installed Runner received trusted mouse down and up events and reordered the two tabs as intended. [Before](../temp/native-probe/6ab8622d-5d74-458e-aad3-458e27318111/sidebar-native-mouse/before.png) and [after](../temp/native-probe/6ab8622d-5d74-458e-aad3-458e27318111/sidebar-native-mouse/after.png) renderer captures were retained. The probe's exact in-drag frame assertion failed, so the [case](../temp/native-probe/6ab8622d-5d74-458e-aad3-458e27318111/sidebar-native-mouse/evidence.json) is partial evidence. Desktop input released and the owned window exited cleanly.
- **Windows authenticated cross-domain drag, unverified:** A [dedicated probe with the normally configured installed Runner](../temp/native-probe/a1de9a25-2ffc-4a5c-baeb-3ec6562f36d6/sidebar-native-cross-domain/evidence.json) reached the shell and added a Runner tab. The Runner disconnected during readiness because it did not provide a v1 control hello. The two authenticated domains could not be established for the mouse gesture. The probe issued no native input, exited cleanly and released its listener and profile.

## 5. User Verification Message
- The Chromium fixture reproduced both defects and verified that release commits each indicated cross-domain position after configuration confirmation. Windows verified displayed WebView2 output and physical same-list reordering. Both cross-domain geometry cases still need authenticated Windows acceptance once the installed Runner establishes its control connection.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"377","task_workload_id":"2c8a33dd193749b6a39003e3db94fd9b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
