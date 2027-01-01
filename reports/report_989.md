# Task Report

## Task Info
- Task Number: 989
- Task Title: Zoom and pan the video editing timeline
- Task Title (KR): 비디오 편집 타임라인 확대·축소 및 좌우 이동
- Summary: The lower timeline zooms to five seconds while the seek bar retains the whole edit. Verified adjacent one-second cuts in an 80-minute browser fixture and checked wheel zoom and keyboard fit in Windows WebView2.
- Summary (KR): 아래 타임라인을 5초까지 확대해도 위 탐색 막대는 편집 영상 전체를 표시합니다. 브라우저에서 80분 영상의 연속된 1초 구간 편집을 확인하고 Windows WebView2에서 휠 확대와 키보드 전체 보기를 확인했습니다.

## Purpose
Long videos compress short editing intervals into extremely small screen areas, making split boundaries and segment selection difficult to identify and manipulate.
Enable precise editing regardless of video duration while retaining the existing compact video editor layout and interaction model.

## Work
- The source-keyed EditedVideo mounts one edited-time window in `src/hub/videoEditor/viewport.ts`. The ruler, segment geometry, marks, split preview, hit tests and seek indicator derive from it. Pixel scrolling would require reconciling separate offsets during resize, hiding and fullscreen. Retained ranges, playback and history keep their existing owners.
- TimelineView clips partial segments, spaces ruler labels and shows passive ticks from verified Fast points. The existing decoder processes one sample at a time because each seek changes its shared clock. A cancellable delay coalesces navigation. Only visible slices request samples, with the existing cache, frame checks and suspension conditions. No new media, export or storage contract.
- Both embedded and standalone editors share the controls and English/Korean help. Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. Its Runner retrieval policy did not apply. Updated the existing `docs/implementation_specs/video_editor.md` via the unchanged Video Editor route in IMPLEMENTATION_SPEC_INDEX.md to describe viewport ownership and the renderer evidence in `tests/e2e/video-editor.spec.mjs` and `video-landscape.mjs`.
- 편집 시간 기준으로 화면 범위와 마우스 좌표를 통일했습니다. 확대·이동은 편집 기록에 남기지 않으며 화면에 보이는 구간만 썸네일로 만듭니다. 기존 분할·재생·내보내기 규칙을 유지하고 한영 도움말을 보완했습니다.

## Validation
- **Functional checks.** npm run build passed with Vite’s chunk size warning. Focused Chromium batches passed (12 regression cases, 8 affected cases and 4 final shortcut checks, with overlap). The Korean 80-minute fixture covered pointer anchoring, both pan methods, both fit controls, global scrubbing, shortcuts, split inspection, adjacent one-second segments, clicks and both drag buttons, selection, gap deletion, undo/redo, hide/restore, resize, fullscreen and canceled, failed and committed replacements. Separate checks covered playback crossings, browsing away, four-second and empty edits, focus guards, marks, Exact hover and retired decoder callbacks.
- The cold fixture rendered within the existing width limit. Fourteen successive wheel events requested at most 16 additional frames with no new media calls. After deletion, displayed samples came from both retained intervals and none from the gap. The navigation checks did not measure decoder latency or benchmark parallel execution.
- **Windows WebView2.** The isolated native probe built and settled twice with a 20-second synthetic H.264 clip. The first Shift+0 attempt did not fit. Added a fallback for an absent physical code. The second probe observed Shift with key `)` and empty code, then full fit. Wheel input on the track and ruler produced a 50% viewport and 12 thumbnails at unchanged playback time. 5 sought to 10 seconds and 0 revealed the start without losing zoom. Native middle releases arrived 837 ms apart, outside the 500 ms double-click interval. Native double-click, middle drag and Shift+wheel remain unverified. Chromium exercised all three. Desktop control and probe processes settled.
- **Rendered review.** These are full-resolution Korean dark-theme Chromium captures with simulated media and synthetic landscape frames, not native captures. The final shortcut rerun reproduced all four PNGs byte for byte. I observed unclipped half-second labels, a translucent overview band, separate selection borders, orange playhead and highlighted split stripe, with the preview retaining most of the window. Independent review remains open.
  - [Full 80-minute editor](../docs/implementation_specs/video-editor/overview.png)
  - [20-minute window and global indicator](../docs/implementation_specs/video-editor/detail.png)
  - [Five-second window, one-second selection and Fast hover](../docs/implementation_specs/video-editor/split.png)
  - [Fullscreen after split inspection](../docs/implementation_specs/video-editor/fullscreen.png)
- **Integrity.** Specification links, UTF-8, LF, Korean comments and git diff --check passed. npm run test:i18n failed. Comparing the original and changed catalogs and source through the same checker produced identical lists of 63 diagnostics, none in the video editor. No unrelated repairs. A bounded search for README.md at the project root returned file not found. The indexed specification and source supplied the relevant contracts.
- **검증 결과.** 브라우저에서 확대·이동, 구간 선택·삭제·복원, 썸네일 범위와 화면 전환을 확인했습니다. 한국어 화면 네 장에서 눈금과 선택 테두리, 재생 위치, 분할 후보를 구별할 수 있었습니다. 실제 WebView2에서는 휠 확대와 Shift+0, 숫자 탐색을 확인했습니다. 가운데 버튼 두 번 클릭과 드래그, Shift+휠은 브라우저에서만 검증했습니다. 번역 검사 오류 63건은 변경 전과 동일했습니다.
