# Task Report

## Task Info
- Task Number: 999
- Task Title: Verify long original paths in preview details
- Task Title (KR): 원본 파일 정보와 공용 파일 작업 연결
- Summary: Chromium displayed the original path across four lines and copied it intact. Windows desktop actions remain unverified.
- Summary (KR): Chromium에서 원본 경로가 네 줄로 표시되고 전체 경로가 그대로 복사되는 것을 확인했다. Windows 데스크톱에서의 파일 작업은 아직 검증하지 못했다.

## Purpose
생성 이미지에 해상도와 형식이 보여도 이름과 경로가 빠지면 사용자는 어떤 파일을 복사하거나 저장할지 확인하기 어렵다. 로컬 첨부와 갤러리에서 확인한 원본을 정보 표시와 파일 작업의 기준으로 삼아, 이후 뷰어와 메시지 링크에서도 같은 파일을 일관되게 다룰 수 있게 한다.

## Work
- The second revision review identified a gap in the short-path examples. I extended the existing attachment case in tests/e2e/preview-views.mjs with a long absolute path containing Korean text and spaces. It measures rendered text fragments against the row and copy button, clicks that button and checks the exact string sent to the clipboard adapter.
- Local, gallery and restored previews use OriginalDetails in src/hub/OriginalFile.tsx. The verified source remains authoritative. useOriginalFile supplies the shared groups and omits information without showInfo for link consumers. Image output stays with the viewer. No production changes or new requests were needed. I checked AgentRunnerHub’s PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md.
- No specification impact. The existing route in docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md and the wrapping and separate copy behavior described in docs/implementation_specs/runner_terminals.md still match OriginalFile.tsx, imagePanels.css and the same test location. This correction is limited to unpublished WG1.

## Validation
- npm run test:e2e -- composer-attachments.spec.mjs --grep "image actions keep full pixels" passed one Chromium case at 1280 × 800 with simulated native transport. The wrapped-path capture shows four lines beside the button. The test distinguished 사진.png from the complete path, retained the path after simulated loss and checked original and rotated output. Git diff checks passed and the UTF-8 comparison preserved untouched bytes.
- Generation 2 resolved the first review’s converted-reference-size finding. Its converted-reference.json records native BMP, ICO and SVG acquisition and the simulated replacement case retaining 1536 bytes. Generation 1 preview-evidence.json covers delayed gallery delivery, restored history, unavailable originals, text, selection and cache behavior. The test-only change leaves those producers and cases unchanged. The earlier localization check still failed with 61 diagnostics against 63 at baseline and no additions per catalog-and-source.json. This correction changes no labels.
- Generation 1 native-evidence.json confirms Windows file-list readback, separate Shell copy and writer checks. The probe used FO_COPY and bypassed paste. Five existing Shell views and window-only identification prevented proving dedicated Explorer ownership. For local and registered files, selection with the preview open, actual paste, associated opening and native Save As confirmation and cancellation remain unverified. These require a Windows desktop with verified process ownership and comparison of resulting files and notices.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-210","work_group_id":"WG1","generation":3}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
