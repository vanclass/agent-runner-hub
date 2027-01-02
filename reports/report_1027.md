# Task Report

## Task Info
- Task Number: 1027
- Task Title: Accurate image titles and compact file information
- Task Title (KR): 이미지 출처에 맞는 제목과 간결한 파일 정보
- Summary: Preview titles and accessible names now agree. Long filenames and paths expand independently. Zoom and rotation remain in the footer.
- Summary (KR): 미리보기 제목과 접근성 이름을 일치시켰습니다. 긴 파일 이름과 경로는 따로 펼칠 수 있고, 배율과 회전은 하단에 유지했습니다.

## Purpose
Clipboard images can currently be described as verified generated images even when they have no generated-image origin.
Long filenames and absolute paths can occupy most of the file information panel, especially in narrow layouts.
Image zoom and rotation are displayed both in the information panel and the persistent viewer footer.
Users need accurate source identification and a compact, readable information panel while retaining access to complete file metadata.

## Work
- Clipboard candidates already carried their origin. The composer passed an empty name, and both FocusedViewer and LocalPreviewViewer defaulted to a verified generated image. The composer now supplies the clipboard label. RunnerGallery and RunnerImagePreviews supply the generated label. FocusedViewer prefers the original basename, then a supplied name, then a neutral image preview. Its title also names the dialog and ImageViewport image. Local attachments and Agent links retain their filenames. Verification and original-file actions are unchanged.
- 클립보드의 출처 정보가 제목에 전달되지 않아 이름 없는 이미지를 검증된 생성 이미지로 표시했습니다. 원본 파일 이름을 우선하고, 제공된 이름이나 확인된 출처에 따라 ‘클립보드 이미지’, ‘생성 이미지’를 사용합니다. 출처도 이름도 없으면 ‘이미지 미리보기’로 표시합니다. 가상의 파일 이름이나 경로를 만들지 않습니다.
- OriginalDetails in OriginalFile.tsx keeps expansion local to each DetailValue. CSS clamps the original text to two filename lines or three path lines. ResizeObserver checks rendered overflow. Copy sends the untouched string. Changing the gallery resource replaces those fields and restores panel focus if the active control disappeared.
- 공용 정보 패널에서 실제 너비에 맞춰 파일 이름은 두 줄, 경로는 세 줄까지 표시합니다. 넘치는 항목만 펼치거나 접을 수 있고 복사는 항상 원문을 사용합니다. 갤러리 항목이 바뀌면 펼침과 스크롤을 초기화합니다.
- ImagePanels no longer renders scale or rotation rows. ImageMenu keeps live footer values and passes rotation for selection geometry. 이미지 정보의 중복 행만 제거하고 회전된 선택 영역 크기와 하단 표시를 유지했습니다.
- Updated the [focused preview specification](../docs/implementation_specs/runner_terminals.md#focused-attachment-and-image-presentation) for naming and overflow. The IMPLEMENTATION_SPEC_INDEX.md route to src/hub and tests/e2e remains current. The AgentRunnerHub Workspace project index had no matching retrieval policy because no Runner requests changed. 기존 구현 명세에 제목과 펼침 동작을 반영했으며 원본 읽기, 캐시, 메뉴 구조는 그대로입니다.

## Validation
- npm run build passed with a Vite chunk-size warning. The final focused npm run test:e2e run with a 300 s suite limit passed all 13 Chromium tests across composer-attachments, preview-views, generated-consumer, runner-gallery and work-pages. The checks covered clipboard, generated, local and Agent image names, text, Markdown, ZIP, PDF, footer updates, rotated selection, focus, Escape, fullscreen and gallery navigation. Git diff checks passed. UTF-8, LF and existing Korean comments were preserved.
- 최종 빌드와 Chromium 테스트 13건이 모두 통과했습니다. 배율 120%와 회전 90°는 하단에서만 표시됐고, 회전된 선택 영역은 60 × 110 px로 확인했습니다. 한글 주석과 파일 인코딩도 유지했습니다.
- The copy bridge received the exact filename and path both collapsed and expanded. Metadata interactions left the source-call count unchanged and the same image mounted without a reload. Gallery read counts were stable across panel toggling. No new acquisition or decoding path was added. Native WebView2, OS clipboard, physical file transfers and internal decoder activity were not measured directly. The neutral unknown-origin label was checked in source because normal image fixtures have an identified source.
- 접힌 상태와 펼친 상태 모두 복사 요청의 값이 원문과 일치했습니다. 메타데이터 조작 때 추가 원본 호출이나 이미지 재로드가 없었습니다. 실제 Windows 클립보드·파일 전송·디코더 내부 동작은 직접 측정하지 않았습니다. 출처 불명 문구는 일반 테스트 입력에 해당 사례가 없어 코드로 확인했습니다.
- [Clipboard / 클립보드](../docs/evidence/preview-metadata/clipboard.png) · [Gallery before / 열기 전](../docs/evidence/preview-metadata/generated-default.png) · [Ordinary details / 일반 파일 정보](../docs/evidence/preview-metadata/generated-details.png)
- [Collapsed / 접힘](../docs/evidence/preview-metadata/collapsed.png) · [Expanded / 펼침](../docs/evidence/preview-metadata/expanded.png) · [Narrow / 좁은 화면](../docs/evidence/preview-metadata/narrow.png)
- Reviewed full Chromium modal captures with synthetic images and simulated native calls. At 1280 × 800 the Korean Black panel keeps the muted labels aligned, the copy icons at the right edge and smaller disclosure text below each value. Korean, spaces and unbroken Latin segments wrap without overlapping the icons. At 380 × 760 the panel sits below the image. At 380 × 640 the lower controls and properties are reachable by scrolling. The 820 × 680 pair shows the fixed header actions and centered gallery navigation.
- 모의 네이티브 호출과 테스트 이미지를 사용한 Chromium 화면입니다. 한국어 다크 테마에서 값 아래의 펼치기·접기 버튼과 오른쪽 복사 버튼이 겹치지 않았습니다. 좁은 화면에서는 하단 패널을 스크롤할 수 있고, 일반 화면에서 정보 패널을 열어도 헤더와 하단 탐색 위치가 유지됐습니다.
- The first focused run reached its 120 s limit after 11 passes. Further checks caught lost keyboard focus after gallery navigation and an incorrect test assumption at 730 px. Restored panel focus when the old button disappears. Only the filename fit at that width, so the test checks each field independently. All three affected checks then passed.
- 첫 실행은 11건 통과 후 제한 시간에 도달했습니다. 추가 검사에서 갤러리 초점 이탈을 수정했고, 730픽셀에서 경로만 넘치는 실제 배치에 맞춰 검사를 분리했습니다. 수정 후 관련 3건이 통과했습니다.
