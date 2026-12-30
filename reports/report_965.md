# Task Report

## Task Info
- Task Number: 965
- Task Title: Image region selection, copy and PNG export
- Task Title (KR): 이미지 영역 선택, 복사 및 PNG 내보내기
- Summary: Shared previews now support movable, resizable pixel selections and rotated crop output while preserving whole-image commands.
- Summary (KR): 공용 미리보기에서 픽셀 영역을 선택하고 이동하거나 크기를 바꿀 수 있습니다. 회전한 선택 영역을 복사하거나 PNG로 내보내며 전체 이미지 명령도 유지합니다.

## Purpose
- Users need to extract and reuse a specific part of an image directly from the Hub preview while keeping image details visible and preserving existing viewing controls.

## Work
- Added viewport-local gesture and overlay state in `src/hub/useImageSelection.tsx`. Attachment, generated and gallery previews reuse the same transforms and discard selection with the keyed viewport. Updated ImageMenu and English/Korean labels for targeting, shortcuts and Escape priority.
- Image output now crops decoded pixels before applying quarter turns. The native PNG branch in `src-tauri/src/image_output.rs` retains source protection and skips original-byte substitution. No additional cache or file editor was introduced.
- Reviewed pointer ownership and call sites. One gesture tracks pan, draw, move or resize. ImageViewport retains view offsets. Deriving the overlay from the source rectangle avoids synchronizing separate screen bounds on every transform. Removed the old inline drag handlers without compatibility wrappers.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No retrieval or Runner request policy matched. Updated `docs/implementation_specs/runner_terminals.md` and its IMPLEMENTATION_SPEC_INDEX.md route for selection ownership, output and dismissal.
- 첨부, 생성 이미지와 갤러리에서 공용 뷰포트가 선택 상태를 관리합니다. 원본 픽셀 좌표를 기준으로 선택 영역을 그리고 회전해 출력하며, 원본 파일 보호와 전체 이미지 저장 방식을 유지했습니다.

## Validation
- `npm run build`, the Windows native probe build and ordinary native library check passed. Verified the specification route and heading, UTF-8 without BOM, LF, readable Korean comments and localized diffs.
- Four focused Chromium cases passed across `tests/e2e/preview-views.mjs`, `work-pages.spec.mjs` and `runner-gallery.spec.mjs`. Corrected the initial test expectation from the five-pixel handle interior to the observed six-pixel outer width and reran the affected case. Inspected the light/dark screenshot and measured dash movement, stroke and handle size. Covered drawing both ways, menu activation, move, resize, cancel, outside click versus pan, transparent interior, border and handle targeting, visibility, full output, Escape, fullscreen and image switching.
- Compared all pixels of the 60 × 110 rotated transparent crop at the clipboard and PNG bridge. Redrawing after rotation, zoom and pan produced identical pixels.
- Windows probe 7d72ee96-a6dd-467a-9b6c-925fea129bb4 used an owned 80 × 60 image. The initial synthetic drop timed out. Staging via the existing attachment fixture succeeded. Scripted viewer gestures produced a rotated 30 × 50 crop. Windows clipboard PNG readback matched all pixels including alpha, and the prior clipboard was restored. Photos displayed Region965.png and Explorer selected the exact source path.
- The real Save As dialog suggested Region965_crop.png. Scoped dialog commands saved the PNG and cancelled a second export. Output pixels matched the expected orientation and alpha without UI marks, source pixels stayed unchanged and the selection remained 30 × 50. The background probe failed its no-activation assertion when the native picker took foreground. Its process stopped without force and resources were released. This was a scripted observation, not a passing background suite.
- 빌드와 Chromium 집중 테스트가 통과했습니다. 확대·이동·회전 후 선택 영역과 출력 픽셀이 일치했습니다. Windows 클립보드와 저장한 PNG의 30 × 50 픽셀 및 투명도, 저장 취소 후 선택 유지, 사진 앱 열기와 탐색기 파일 선택을 확인했습니다.
- 최초 모의 드롭 시간 초과 후 기존 첨부 테스트 방식으로 전환했습니다. 저장 창이 전면에 표시되어 백그라운드 검사 자체는 실패했으며 테스트 프로세스와 자원은 정상 정리됐습니다.

## Findings
- Native save-dialog automation needs a foreground-capable probe for a clean suite result. The tested background mode rejects the picker’s activation. Photos and Explorer windows were left under Windows control because their host processes are shared.
- 저장 대화 상자를 포함한 자동 검사는 전면 표시를 허용하는 환경이 필요합니다. 공유 프로세스인 사진 앱과 탐색기 창은 강제로 닫지 않았습니다.
