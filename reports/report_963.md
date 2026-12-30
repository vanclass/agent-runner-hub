# Task Report

## Task Info
- Task Number: 963
- Task Title: Copy and save complete Agent messages
- Task Title (KR): Agent 메시지 전체 복사 및 저장
- Summary: Added a shared footer for intermediate and final messages, simultaneous Markdown and HTML copy, and Markdown or single-file HTML saving.
- Summary (KR): 중간 메시지와 최종 답변에 공통 하단 버튼을 추가했습니다. 복사하면 Markdown과 HTML을 함께 제공하며, 저장할 때는 원문 또는 이미지 포함 HTML을 선택합니다.

## Purpose
- Users should be able to reuse complete Agent responses, transfer them to other applications and preserve formatted answers with their images without manually selecting long log content or collecting individual image files.

## Work
- Live and historical mixed output use the same Agent article. RunnerContent and PageContent own committed source and block identity. History uses recorded Markdown or the recoverable Agent range for older records. Standalone, combined and delayed final answers use the same agent_message path across providers. Separate completion records, unsupported terminal text, figures and rich components stay independent.
- MessageFooter replaces the image-only condition on whole-message copy. Code blocks keep their own button. The footer owns its menu, progress, error and timed feedback. Reader changes abort preparation and clear feedback. A native commit already submitted can still finish.
- messageExport uses the shared Markdown tokens and static React elements instead of scraping the optimized log. The original text goes to Markdown and clipboard text. Only rich output requests verified generated placements or eligible local images. Protected bindings cannot fall back to local reads. Missing images keep their references with one partial notice. The focused viewer and its controls are unchanged.
- Native message_export stages files beside the chosen destination and commits after successful writing. Cancellation creates no file. Sequential binary transfers share existing read limits and bound transient memory to one image at a time plus the output. Native Base64 encoding expands images by about a third. Clipboard publication still needs the complete fragment and OS copies in memory.
- Windows uses clipboard-win under one lock to detect HTML registration or publication failure, including text-only completion. The installed clipboard plugin accepts alternative text but its Windows backend skips an unsuccessful format registration. macOS uses the plugin with both representations.
- Applied AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Updated the existing docs/implementation_specs/runner_terminals.md and IMPLEMENTATION_SPEC_INDEX.md for the handoff between src/hub/outputRenderers.tsx, MessageFooter.tsx, messageExport.tsx and src-tauri/src/desktop_terminal/message_export.rs. No Runner protocol or storage changes.
- 실시간·복원 메시지와 최종 답변에서 같은 원문과 이미지 연결 정보를 사용합니다. 코드 복사와 기존 이미지 뷰어를 유지하고, 사용자가 요청한 경우에만 이미지 데이터를 순서대로 처리합니다. 실패한 이미지는 원래 참조로 남기고 부분 완료를 한 번 알립니다. 저장을 취소하면 파일이 생성되지 않습니다.

## Validation
- npm run build passed with a chunk-size warning. An earlier filtered shell pipeline returned a nonzero status after Vite finished, so the final run captured npm exit 0 directly. 최종 빌드가 성공했으며 번들 크기 경고가 남았습니다.
- Focused Chromium tests in tests/e2e/work-pages.spec.mjs and message-export.mjs passed 22 cases on simulated Runner and native transport. Covered default Codex and Claude selection, Direct, Pure Direct, Task, Issue, Design, restored Work and cold history. Checked Korean labels, order, hover, keyboard, outside dismissal, checkmark reset, cancellation, write and copy errors, page changes, code copy, selection, resize, inactive readers and image viewing. Corrected an initial regression that changed the terminal fallback for oversized legacy text without Markdown.
- Compared the long source with clipboard text and Markdown save payloads. Markdown saving added no image reads. Opened a separately written HTML file in Chromium without source files. All 11 generated, ordinary and repeated placements decoded. Formatting, links, escaped markup, narrow layout, missing reference and partial notices passed.
- Under simulated pressure, 26 generated placements sent 335,306,712 binary bytes in 2.26 s to a counting bridge with cache eviction and reacquisition. The shared cache remained within 256 MiB. This excludes native encoding, disk and clipboard time. The empty-session test observed no image work. No idle export timer or conversion is scheduled.
- Native Rust tests exercised UTF-8 file staging, image encoding, abandonment and failed publication. Creating a separate Windows station failed with OS error 5. The first text-only backup guard declined Chromium data. The revised opt-in clipboard test preserved the supported text and browser formats under one lock, observed CF_UNICODETEXT and HTML Format together and checked UTF-8 offsets and fragment markers against Korean and emoji text. The file test passed again after adding buffered encoding.
- The project-wide npm run test:i18n check failed. Catalog inspection found the same 45 errors before and after, including minigame and unrelated unused keys. All 16 message keys passed focused checks. Verified specification links, UTF-8, LF, byte preservation, readable Korean tuning comments and git diff --check.
- Real provider runs, the native Save As interaction and overwrite prompt, packaged WebView IPC, macOS and receiving applications were not exercised. Browser tests use controlled fixtures. Clipboard recipients may choose plain text or omit data URL images.
- 브라우저 22건과 새 번역 16건을 확인했습니다. 실제 Windows 클립보드에서 두 형식과 한글·이모지 경계를 확인했고, 독립 HTML에서 이미지 11개가 표시됐습니다. 26개 이미지 전송량은 모의 환경 측정치입니다. 기존 번역 검사 오류 45건은 동일합니다. 실제 공급자 실행, 운영체제 저장 창, 패키지 앱, macOS와 외부 앱 붙여넣기는 미검증입니다.
