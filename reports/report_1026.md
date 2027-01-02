# Task Report

## Task Info
- Task Number: 1026
- Task Title: Compact image preview context menu
- Task Title (KR): 이미지 미리보기 우클릭 메뉴 간소화
- Summary: Grouping rotation and zoom reduced the menu from 20 to 15 rows and from 672 to 503 px at 1080 × 680. Icons and separate save labels clarify the output.
- Summary (KR): 회전과 배율을 묶어 1080 × 680 화면에서 메뉴를 20행에서 15행으로, 높이를 672px에서 503px로 줄였습니다. 아이콘과 저장 문구로 원본 파일과 이미지 출력을 구분했습니다.

## Purpose
The image preview context menu currently occupies almost the entire height of a 680-pixel viewport.
Common original-file commands have icons while image-specific commands lack them.
Original-file saving and image-output saving are insufficiently distinguished.
Users need a compact, consistent menu that preserves existing image editing, viewing and file operations.

## Work
- ImageMenu reuses HubContextMenu positioning, pointer and keyboard navigation, dismissal and focus restoration. The shared flyout now renders supplied shortcut text. Focused viewer styling aligns shortcuts without stretching arrows. Image commands use the original file actions’ 16 px line icon convention.
- ImageMenu에서 HubContextMenu의 배치, 포인터·키보드 탐색, 닫기와 포커스 복원을 재사용했습니다. 하위 메뉴에 전달된 단축키를 표시하고 미리보기의 화살표와 단축키 정렬을 분리했습니다. 이미지 명령에는 파일 작업과 같은 16px 선 아이콘을 적용했습니다.
- Image-only labels distinguish original files from image output. Existing handlers still own file availability, output and selection. Close omits Escape when selection mode, a region or a panel takes priority. The AgentRunnerHub PROJECT_POLICY_INDEX.md retrieval policy did not apply because Runner requests are unchanged.
- 이미지 메뉴에서만 ‘원본 파일 다른 이름으로 저장’과 ‘이미지 다른 이름으로 저장’을 구분했습니다. 파일 사용 가능 여부, 이미지 출력과 선택 처리는 유지했습니다. 선택 모드나 선택 영역, 패널이 Escape를 먼저 처리하면 닫기에 표시하지 않습니다. Runner 요청 경로는 변경하지 않아 프로젝트 정책 색인의 정보 조회 정책은 적용 대상이 아닙니다.

## Validation
- Production build passed. Eight focused Chromium cases passed, including generated images, local attachments, selection and rotated output, original file operations, ZIP and Agent menus. Both cases extended with English labels and selection shortcut checks passed again. UTF-8, LF and unchanged Korean comments verified.
- 빌드와 Chromium 테스트 8건이 통과했습니다. 생성 이미지, 로컬 첨부, 선택·회전 결과, 원본 파일 작업, ZIP과 Agent 메뉴를 확인했습니다. 영문 문구와 선택 상태별 단축키 검사를 보강한 2건도 재통과했습니다. UTF-8과 LF, 한글 주석 보존을 확인했습니다.
- Korean Black, same image and invocation at 1080 × 680. The normal menu saved 169 px (25%). Four dividers separate five groups. Icons, text, arrows and shortcuts align without overlap. All seven submenu actions ran. Pointer crossing, leftward placement at the right edge, arrow keys, Enter, Escape and dialog focus passed.
- 한국어 검은색 테마에서 같은 이미지와 클릭 위치로 비교해 높이가 169px(25%) 줄었습니다. 구분선 4개로 5개 그룹을 나누고 아이콘, 문구, 화살표와 단축키가 겹치지 않음을 확인했습니다. 하위 명령 7개, 포인터 이동, 오른쪽 경계에서 왼쪽 배치, 방향키, Enter, Escape와 대화상자 포커스 복원을 확인했습니다.
- [Before · 변경 전](image-menu/before.png) · [Normal · 기본](image-menu/normal.png) · [Rotate · 회전](image-menu/rotate.png) · [Zoom · 배율](image-menu/zoom.png) · [Selection · 선택 영역](image-menu/selection.png)
- These are headless Chromium renders with simulated Tauri calls. Native WebView, Explorer, OS clipboard payloads and save dialogs remain unverified. The fixture observes command arguments and output bytes.
- 캡처는 Tauri 호출을 모의한 헤드리스 Chromium 결과입니다. 명령 인수와 출력 바이트를 검사했으며 네이티브 WebView, 탐색기, 운영체제 클립보드와 저장 대화상자는 직접 확인하지 않았습니다.
- npm run test:i18n failed the catalog integrity case. The same checker returned identical lists of 81 diagnostics on HEAD and the changed inputs, including dynamic image label keys reported as unused. The three additional keys introduced no new diagnostics.
- 전체 번역 검사는 실패했습니다. 변경 전후 같은 검사기로 비교한 결과 동적 이미지 키의 미사용 판정 등 81건이 모두 일치했고 새 키 3개로 추가된 오류는 없습니다.
