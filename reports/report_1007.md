# Task Report

## Task Info
- Task Number: 1007
- Task Title: Preview file commands, format details and ZIP entry targeting
- Task Title (KR): 형식별 미리보기와 우클릭 메뉴 통합 및 ZIP 작업 대상 구분
- Summary: Preview menus share the original file commands. ZIP entry copies use the clicked name or internal path. Viewers show available format details and keep image and text actions separate.
- Summary (KR): 미리보기에서 원본 파일 메뉴를 통일하고 ZIP 내부 항목의 이름과 경로를 따로 복사할 수 있게 했습니다. 파일 정보에 형식별 속성을 표시하고 이미지와 텍스트 작업을 구분했습니다.

## Purpose
ZIP 내부 항목을 선택했을 때 사용자가 복사하려는 이름이나 경로와 실제로 열고 저장할 압축파일은 서로 다르다. 메뉴에서 두 대상을 명확히 구분하고, 이미지와 문서에서도 각 뷰어의 전용 기능을 유지하면서 같은 순서로 원본 작업을 찾을 수 있게 한다.

## Work
- The audited ZIP finding applied to the recursive tree. WG2 already supplied the shared shell and passed the original through local dispatch. I connected PreviewMenu.tsx to that shell and WG1’s OriginalFile groups. ArchivePreview supplies the clicked row or summary identity. The menu snapshots that identity or the browser selection before moving focus, avoiding a second selection model or a path inferred from display text. The original remains the sole filesystem target.
- The shell handles headers, blank space and document content. ImageMenu keeps region, pixel and view actions in the viewport. Input editing stays native. Existing renderers supply counts and structure through the panel portal as their results become available. The generated label uses verified original identity. No parser, cache, desktop operation or Agent message handler changed.
- Updated the existing focused attachment section in docs/implementation_specs/runner_terminals.md and the IMPLEMENTATION_SPEC_INDEX.md route for menu ownership and data sources. The AgentRunnerHub project index had no additional retrieval rule for these presentation changes. This unpublished Candidate remains subject to independent review and Runner SCM.

## Validation
- npm run build passed. The focused Chromium batch passed 38 of 40 cases. The first ZIP assertion sampled cancellation during event capture and a text search assertion matched the new copy notice too. I checked the event after dispatch and waited for the copy notice to clear. Both cases passed on rerun. Only these tests changed after the batch. See checks.txt and preview-first.mjs.
- tests/e2e/preview-views.mjs verified actual right-click cancellation, nested folder and file clipboard values, outer ZIP bridge arguments, header and blank-space groups, edge bounds, dismissal and focus. The fixture showed 38 files and four folders. Selected text copied const and full text retained the original source. PDF navigation, text modes, tables, changes, pixel output and selection checks passed. tests/e2e/runner-gallery.spec.mjs verified switching originals, fullscreen and stale lookup isolation.
- I inspected the Korean dark ZIP menu at 1280 × 800 and the generated image panel at 820 × 680. Captures zip-menu-ko.png and gallery.png show separate target headings, aligned commands and current image details. Origins are in checks.txt.
- npm run test:i18n failed the catalog assertion. The checker returned the identical 81 diagnostics on HEAD and the Candidate, including dynamic image keys and existing literal labels. All 15 added keys passed comparison. Localized edits retained LF, UTF-8 and Korean comments. git diff --check passed.
- Chromium exercises the Hub handlers with fixture data and simulated desktop IPC. Under the approved verification amendment, native WebView menu behavior and real desktop effects remain unverified. Later Windows checks should confirm nested ZIP right-click suppression, Explorer selection, associated opening, paste into another folder and Save As confirmation and cancellation for local and generated originals. Shared desktop applications and pickers were outside this isolated fixture.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-210","work_group_id":"WG3","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
