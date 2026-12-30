# Task Report

## Task Info
- Task Number: 961
- Task Title: Shared image viewport and fullscreen controls
- Task Title (KR): 공통 이미지 뷰포트 및 전체 화면 조작
- Summary: Attachments, generated images and gallery previews share pointer-centered zoom, pan, fit, actual size, rotation and fullscreen controls.
- Summary (KR): 첨부·생성·갤러리 이미지에 포인터 중심 확대, 이동, 화면 맞춤, 실제 크기, 회전 및 전체 화면 조작을 적용했다.

## Purpose
- Users need to inspect image details precisely while retaining the existing unobstructed preview experience and a consistent coordinate basis for subsequent region selection and image extraction.

## Work
- `src/hub/ImageViewport.tsx` owns per-image pan, zoom mode, turns and temporary percentage feedback. `imageGeometry.ts` exposes `geometry(frame, view).imageToViewport`, `viewportToImage` and `resetRotation`. One DOMMatrix drives rendering and conversion between decoded pixels and viewport-local CSS pixels. At 100% one decoded pixel spans one CSS pixel. Keeping the live image element avoids duplicate canvas state and preserves playback.
- 이미지별 이동·배율·회전과 일시적인 배율 표시는 ImageViewport가 관리한다. 같은 행렬로 이미지 픽셀과 뷰포트 좌표를 양방향 변환하며 원본 이미지 요소를 유지한다.
- `FocusedViewer` binds `useImageFullscreen.ts` to the image dialog lifetime. Tauri reads prior fullscreen state and serializes window changes with the main window's set-fullscreen permission. `HubModal` handles dismissal and focus, including opt-in image close events. `RunnerGallery` retains navigation. Local and generated resource owners still supply the URLs.
- 전체 화면 수명은 이미지 대화상자에 연결했다. 창 상태 복원은 전체 화면 훅이, 닫기와 포커스 복원은 기존 모달이 담당한다. 갤러리 탐색 및 리소스 소유권은 유지했다.
- Updated the focused preview contract and source/test routes in `docs/implementation_specs/runner_terminals.md` and `IMPLEMENTATION_SPEC_INDEX.md`. The Workspace AgentRunnerHub PROJECT_POLICY_INDEX had no applicable retrieval policy because Runner requests are unchanged.

## Validation
- TypeScript/Vite and the Windows Tauri probe built successfully after moving unsupported React close capture to HubModal's dialog close event. The focused `image-fullscreen` case in `tests/native/preview-views.mjs` staged a local PNG through the mounted selection. Scripted WebView F11 filled the monitor. F11 and Escape restored the previous client dimensions with the image open. Closing in fullscreen also restored them. Physical key delivery and a previously maximized window were not observed.
- Windows Tauri 빌드와 실제 창 검사를 통과했다. WebView에 키 이벤트를 보내 F11 진입·복귀, Escape 후 이미지 유지, 전체 화면에서 닫을 때 기존 창 크기 복원을 확인했다. 물리 키 입력과 최대화 상태에서의 복귀는 미확인이다.
- The broader native preview case timed out on the first JPEG thumbnail before opening the viewer. Its simulated Tauri drop does not exercise Windows WebView2 file transfer. The focused case used the existing staging fixture to isolate window behavior. Native multi-format loading through that drop remains unverified.
- 기존 네이티브 검사는 첫 JPEG 썸네일을 불러오지 못했다. 별도 첨부 픽스처로 창 동작을 확인했으며 드롭을 통한 여러 형식의 로딩은 검증하지 못했다.
- Fourteen distinct focused Chromium checks passed across the final relevant runs in composer attachments, generated consumer and Runner gallery. They covered coordinate round trips and rotation reset, combined rotation, drag and pointer zoom, fit, actual size, temporary bottom-center feedback, double and middle clicks, gallery controls, filtering, scroll, focus, dismissal, URL disposal and failed reads. Corrected integer wheel coordinates and fractional browser measurement tolerances. A half-pixel alignment failure on a two-pixel GIF led to pixel alignment at actual size. Screenshot samples then showed both frames before and after rotation and zoom.
- Chromium 집중 검사 14건이 통과했다. 좌표 변환, 회전·이동·확대, 배율 표시, 더블 클릭과 가운데 클릭, 갤러리 탐색·복귀, 포커스 및 리소스 해제를 확인했다. 실제 크기의 픽셀 정렬을 수정한 뒤 회전·확대 전후 GIF 두 프레임을 확인했다.
- `npm run test:i18n` failed on 45 catalog diagnostics. Comparing with HEAD through the same checker produced identical diagnostics, including the minigame attribute and unused keys. The new translation pair added none. UTF-8, LF, preview index paths, heading and diff checks passed.
- 번역 검사에서 기존과 동일한 진단 45건이 발생했다. 새 번역 오류는 없었고 인코딩과 문서 경로 및 변경 사항 검사는 통과했다.
