# Task Report

## Task Info
- Task Number: 967
- Task Title: Shortcut help, image information and narrow selection movement
- Task Title (KR): 이미지 단축키 도움말과 정보 표시 및 좁은 선택 영역 이동 개선
- Summary: Added localized help and live image details across attachment, generated and gallery previews. Fixed narrow selection dragging and gallery focus during layered dismissal.
- Summary (KR): 첨부 이미지, 생성 이미지, 갤러리 미리보기에 단축키 도움말과 실시간 이미지 정보를 추가했습니다. 좁은 선택 영역 이동과 단계별 닫기 시 갤러리 포커스를 수정했습니다.

## Purpose
- Users need discoverable image controls and accurate image information without sacrificing preview space, image visibility or the existing selection and output workflows.

## Work
- ImageMenu owns one open panel per keyed ImageViewport. ImagePanels renders keyboard and information buttons in the filename header or over a headerless image. F1, I and the general menu share the same panels. Outside clicks, toggling, Tab and Escape stay inside the preview. Gallery navigation restores focus before replacing a focused image control.
- Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Reused verified Runner metadata, clipboard Blobs, validated local paths and the format catalog. Native local_preview.rs supplies the input byte count before conversion. No additional requests, scans or duplicate images. SVG and ICO sizes describe the raster preview. Transparency describes format support only. Unknown sizes and pathless names and paths are omitted.
- Viewer geometry and selection remain authoritative for zoom, rotation and oriented crop size. Native text selection and copying avoid a second clipboard implementation. useImageSelection caps inward resize reach at one quarter per axis and retains the full outer handle target. Output and fullscreen owners are unchanged.
- Updated the focused presentation section in docs/implementation_specs/runner_terminals.md and its IMPLEMENTATION_SPEC_INDEX.md route for src/hub/ImagePanels.tsx, ImageMenu.tsx and the work-pages gallery and preview checks.
- 헤더 또는 이미지 위에 두 버튼을 배치하고, 원본과 변환된 미리보기 정보를 구분했습니다. 선택 영역의 안쪽 크기 조절 범위만 제한해 중앙 이동과 바깥 핸들 동작을 유지했습니다.

## Validation
- npm run build passed. Seven focused Chromium cases passed in tests/e2e/preview-views.mjs, runner-gallery.spec.mjs and work-pages.spec.mjs. Two affected cases passed again after Tab containment. Reviewed English Light, Korean Black and fullscreen captures. Checked 32 px buttons, 18 px icons, 6 px gap, fixed placement, both panels, menu and keyboard entry, backdrop and focus return. Converted SVG metadata used a simulated native response. Generated PNGs omitted filename and path.
- Compared the original and corrected hit functions at 4, 5 and 6 CSS pixels. Centers changed from resize to move. Browser drags moved and resized 4 px wide, 6 px high and zoomed-out regions. Checked ordinary movement, region targeting, handles, hidden rotated selection dimensions and output pixels, whole save, text clipboard readback and filename/path IPC arguments.
- The first run timed out after incorrect zoom expectations and gallery arrow leakage. Rotation fit was 95%, so the test now sets actual size before expecting 120%. Capture-phase routing fixed arrow leakage. A rerun exposed lost focus on image replacement and premature dismissal on Escape. Returning focus to the dialog fixed it. Menu, panel, drag, selection, fullscreen and preview dismissal passed in combined cases.
- Windows tests/native/preview-views.mjs image-fullscreen passed on the rebuilt Tauri host with scripted WebView2 keys, panel focus, local PNG filename, dimensions and byte count, Escape inside fullscreen and native window restoration. Physical key interception and native clipboard readback remain unobserved. Reused the established WG1–WG3 native file-action coverage for unchanged paths. No new picker or external application checks.
- Checked specification links and owner semantics, localized patch bytes, UTF-8, LF and preserved Korean comments. git diff --check passed.
- 브라우저 7개 사례와 Tab 보완 후 관련 2개 사례가 통과했습니다. Windows WebView2에서 스크립트 키 입력으로 정보 표시와 전체 화면 복원을 확인했습니다. 실제 키보드 입력과 운영체제 클립보드 재확인은 수행하지 않았습니다.
