# Task Report

## Task Info
- Task Number: 1005
- Task Title: Original file actions on Agent message links
- Task Title (KR): 에이전트 메시지의 로컬 파일 링크에 원본 작업 메뉴 연결
- Summary: Right-clicking a local Agent link offers five actions for that file without opening the preview.
- Summary (KR): 에이전트 메시지에서 로컬 파일 링크를 우클릭하면 미리보기를 열지 않고도 해당 원본에 대한 다섯 가지 작업을 선택할 수 있습니다.

## Purpose
Review archive 같은 링크에서 바로 파일을 관리하려는 사용자는 미리보기를 먼저 열어야 하거나 WebView 기본 메뉴를 만나게 된다. 클릭한 링크의 원본을 직접 열고 복사하거나 저장할 수 있게 하면서, 기존 좌클릭과 메시지 읽기 흐름을 유지한다.

## Work
- The diagnosed link buttons only handled activation. In src/hub/AgentReferenceView.tsx I bound the context event to local links and inline local images. LocalReference owns transient feedback and menu position for the parsed target. Changing targets resets that state. Only the open menu mounts WG1's useOriginalFile hook, which supplies the five actions, their availability, icons and order. HubContextMenu handles placement, dismissal and focus. Feedback styling lives in src/hub/mixedOutput.css.
- I left the parser, log handling, generated image ownership, preview controls and native transport unchanged. The AgentRunnerHub project index had no matching Runner retrieval change. I updated only Agent Markdown references in docs/implementation_specs/runner_terminals.md. The existing IMPLEMENTATION_SPEC_INDEX.md route still reaches that section and tests/e2e/work-pages.spec.mjs. Separate reference tests and specification paragraphs avoid the viewer and shared menu edits. Runner owns integration of this unpublished Candidate.

## Validation
- npm ci and npm run build succeeded. Vite warned about chunk size. The focused headless Chromium run 65434a4e-a384-486c-9b8a-ab51a217cc63 passed nine of ten tests. The photo menu covered the center of the ZIP link, so Playwright timed out before switching targets. I moved the test click to the exposed link edge and added a check for browser menu cancellation. The affected test passed in fb649b9d-a529-4e8e-9c79-7a5ab65d4d73. Only that test changed after the first run.
- I inspected reference-menu.png from the rerun at 1280 × 800. Five aligned icon rows and two separators fit in view. The tests checked focus return, target switching, ZIP preview, document and image links, unavailable actions, clipboard text readback, web handling, final and earlier pages and restored history. Regression cases exercised message export, code copy, selection drag, generated image ownership and enlargement. The fixture simulated Tauri calls. The first inspection occurred on demand.
- I reused the retained WG1 report for the unchanged Windows file-list readback and separate writer checks. The existing desktop cannot guarantee ownership of Explorer windows. Per the approved validation amendment, native WebView appearance and desktop effects remain unverified. Later Windows checks should open the linked file in its associated app, confirm Explorer selects it, paste into a different folder, compare pasted and saved bytes to the original and confirm Save As cancellation creates no file or error.
- Git diff checks passed. UTF-8 readback preserved the Korean timing comment added to explain notice duration, the supplied Purpose and report identity.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-210","work_group_id":"WG4","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
