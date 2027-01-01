# Task Report

## Task Info
- Task Number: 1006
- Task Title: Keep file preview controls fixed while details are open
- Task Title (KR): 미리보기 헤더와 탐색 위치를 고정하고 파일 정보 패널 정리
- Summary: File details now share space with the preview. The information button stays under the pointer and gallery navigation stays centered as files change.
- Summary (KR): 파일 정보가 본문 옆이나 아래에 열립니다. 같은 위치에서 정보 버튼을 다시 눌러 닫을 수 있고, 사진을 넘겨도 탐색 버튼은 가운데에 유지됩니다.

## Purpose
이미지 위의 버튼과 본문을 가리는 정보 패널 때문에 파일 속성과 콘텐츠를 함께 보기 어렵다. 정보를 펼쳐도 읽던 위치와 탐색 버튼이 유지되어, 포인터를 옮기지 않고 같은 버튼으로 패널을 닫을 수 있게 한다.

## Work
- The approved WG2 layout replaces floating controls and separate viewer titles. FocusedViewer owns the header, panel visibility, footer and fullscreen lifetime. The gallery can replace its keyed ImageViewport without closing the panel. Changing panel visibility leaves the content mounted.
- Reused the published WG1 OriginalFile actions and rows. The header and image menu share inspection and busy state. Unknown originals retain disabled action slots and a localized label. AttachmentIcon now supplies the same marks to attachment tiles and previews.
- Moved image help and properties into the body split. ImageViewport retains zoom, pan and selection. The image footer centers gallery controls across the full modal. Text and PDF supply their existing controls through PreviewFooter. PDF resize preserves the leading page and relative offset. ZIP retains its tree and entry sizes.
- Updated the existing focused attachment description in docs/implementation_specs/runner_terminals.md and the owner route in IMPLEMENTATION_SPEC_INDEX.md. Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md. The existing Runner retrieval path is unchanged. Format-specific menu expansion and Agent link menus remain outside WG2.

## Validation
- npm ci and npm run build succeeded. Vite warned about large chunks. Source inspection confirmed one panel state owner, three image entry points and no old floating controls or duplicate close toolbars. Checked the specification anchor and 36 routed paths. Git diff and UTF-8 checks passed, including the Korean tuning comments moved with notification timing or preserved in place.
- The initial 10 Chromium checks gave 7 passes and 3 failures. The new header height put actual-size rotation on a half pixel in both composers. Tab from shortcut help moved to navigation. The screenshots also showed absolute tile positioning hiding the type icon. Corrected header sizing, icon positioning and help focus, then rechecked both composers and gallery.
- npm run test:e2e passed 29 focused preview, gallery and work-page cases plus 7 generated-consumer cases. The strengthened text case passed again with one delayed inspection, unchanged control bounds and retained scroll. The earlier suite remains applicable to the unchanged cases. Selection, rotated output, gallery changes, layered Escape, simulated F11, PDF page retention and structured document controls passed.
- Inspected the Playwright captures from run 777b38c0-7210-4f7b-a025-4325f919a665. wide-ko.png and narrow-ko.png show the long Korean name at 1280 × 800 and 380 × 640. Both checks used a second click without pointer movement and retained the same image node without a new load. gallery-en.png shows the 820 × 680 gallery with centered navigation at 120% and 90°.
- Browser checks use fixture files and simulated native calls. Both native probe modules passed syntax checks. The isolated native profile has no supplied HUB_RUNNER_ACCEPTANCE_ROOT, so native window restoration and physical F11 remain unverified. Under the approved verification amendment, later Windows checks should confirm Explorer selection with the preview open, actual file paste, associated opening and Save As confirmation and cancellation for local and generated files. WG1's retained report records the separate Shell ownership limitation. No desktop effects are claimed here.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-210","work_group_id":"WG2","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
