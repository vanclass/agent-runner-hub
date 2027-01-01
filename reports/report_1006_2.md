# Task Report

## Task Info
- Task Number: 1006
- Task Title: Keep file preview controls fixed and preserve clipboard image size
- Task Title (KR): 미리보기 헤더와 탐색 위치를 고정하고 파일 정보 패널 정리
- Summary: The shared preview keeps controls in place as details open. Pasted PNGs show their size while filesystem actions remain disabled.
- Summary (KR): 공용 미리보기에서 파일 정보를 열어도 버튼 위치가 유지됩니다. 붙여넣은 PNG는 파일 크기를 표시하고 원본 파일 복사와 위치 열기는 비활성 상태로 유지합니다.

## Purpose
이미지 위의 버튼과 본문을 가리는 정보 패널 때문에 파일 속성과 콘텐츠를 함께 보기 어렵다. 정보를 펼쳐도 읽던 위치와 탐색 버튼이 유지되어, 포인터를 옮기지 않고 같은 버튼으로 패널을 닫을 수 있게 한다.

## Work
- WG2 keeps panel visibility and fixed header and footer geometry in FocusedViewer. The image and document viewers retain their own content and view state.
- For clipboard-size, LocalPreviewViewer previously required a path property before forwarding the descriptor. It now forwards every image, including the size supplied by ComposerAttachments from the captured Blob. WG1 OriginalDetails remains the sole size formatter. The file hook still gates inspection and actions on a real path. Both generated preview callers already forward byte counts independently.
- For header-feedback, the Korean Black test in tests/e2e/preview-views.mjs now compares the inactive button background and SVG stroke before and during hover and checks its localized title. No styling change was needed.
- No specification impact from this repair. The focused preview route in docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md and the pathless action contract in runner_terminals.md still match src/hub/LocalPreviewViewer.tsx and tests/e2e/composer-attachments.spec.mjs. The AgentRunnerHub project index disclosed no additional retrieval rule for this local display change.

## Validation
- npm run build passed with a Vite chunk size warning. Project Chromium run 55be14a0-ce64-4d7b-890f-2d7e0b309d2f passed both focused cases with simulated desktop IPC. Inspected the rendered captures. The paste fixture showed 70 B with title 70 bytes, no name or path rows, and disabled copy and reveal. The inactive information button gained a gray background and brighter icon before turning blue on activation.
- The Korean case also preserved control bounds and the loaded image at 1280 × 800 and 380 × 640. A second click without moving closed details. The long name wrapped inside the side or bottom panel. UTF-8, Korean fixture text and LF checks passed.
- Reused WG2 generation 1 suite.txt, late.txt, generated.txt and gallery-en.png for unchanged gallery navigation, selection, Escape, fullscreen requests, file actions, document scroll and late metadata. The earlier two anchor failures and help focus failure were corrected before those passing runs. The adapter change only affects images without a path property, and the test additions leave those earlier flows intact.
- The fixture cannot establish Windows shell or window effects. In Windows Hub, check F11 entry, exit and close restoration, Explorer selection and pasting a copied original into a folder. Associated opening and Save As confirmation or cancellation also remain native checks outside this repair.

## Findings
- The paste capture shows the existing title “Enlarged verified generated image” for clipboard content. The fallback in FocusedViewer does not distinguish image origin. A neutral localized clipboard title would avoid that implication. This wording falls outside the two assigned corrections.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-210","work_group_id":"WG2","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
