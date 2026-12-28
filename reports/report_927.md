# Task Report

## Task Info
- Task Number: 927
- Task Title: Compare live Hub transcripts with completed history after restart
- Task Title (KR): Hub 실시간 출력과 재시작 후 완료 이력 비교
- Summary: All eight Windows execution paths preserved the compared content and original page. The native command and Account checks passed. Only tests and fixtures changed.
- Summary (KR): Windows의 여덟 실행 경로에서 비교한 내용과 원래 페이지가 유지됐다. 명령과 계정 변경 후 실시간 복귀도 통과했다. 테스트와 픽스처만 수정했다.

## Purpose
- Users must be able to review the execution information they originally saw in the live terminal after work completion and Hub restart.

## Work
- Reviewed report 925 and the existing page-history and work-pages checks. In `tests/native/webdriver/page-history.mjs` and `mounted-runner.mjs`, captured the selected page’s rendered mixed output before settlement. The saved latest selector can still point to an earlier turn. Compared the live selector to the completed checkpoint and the actual page reopened in the same tab with a new session.
- Extended `page_history_fixture.py` and `task-recovery-bootstrap.py` to defer the scripted success signal until observation. Immediate settlement had already replaced the live view with history. Used submitted cards, Markdown receipts, a labeled Task revision with matching metadata, repeated Work Group output and the current Reporter completion binding. A bare hash in a trial fixture was independent output alongside metadata. The Runner’s labeled publication row appeared once.
- Compared ordered visible text without collapsing repeated messages, plus diagnostic layout, card styling, Markdown elements and image placement. Ignored padding, wrapping whitespace, rule length, copy controls and image loading status. Checked redraws separately. No Hub-owned preservation defect was demonstrated. Production history v2, rendering, requests and execution controls are unchanged.
- Checked the AgentRunnerHub Workspace PROJECT_POLICY_INDEX.md and Runner information retrieval policy. No new retrieval or storage. The Product had no registered design domains. No specification impact under `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md` and `runner_terminals.md` Work pages. The same native and browser test paths cover the existing contract.
- 실행 완료 직전 선택한 페이지의 실제 표시 내용과 선택자를 수집했다. 완료 후 저장된 선택자와 재시작 후 같은 탭에서 연 페이지를 대조했다. 완료 이력을 실시간 출력으로 오인하지 않도록 픽스처의 완료 통보를 늦췄다. Hub의 누락이나 중복은 확인되지 않아 제품 동작을 유지했다.

## Validation
- Windows native WebView with authenticated Local Control and scripted Runner work. `runner-page-history` passed in e934f054-4f68-4094-bb29-803f03c34805. Direct, Pure Direct, Subagent, Task, Issue, Design, Language and Art all showed running work without history at capture. Each restored the original selector on page 2 after a full restart. No earlier turn leaked in. The retained records reported complete coverage.
- Instructions, additional input where emitted, progress, answer, emphasis, lists, table cells and inline code matched. Task showed abcdef1234567890 once. Design, Language and Art ended without a divider. Other modes retained the original 17s completion. Issue kept both agent execution rows, two VALIDATION_FAILED causes (missing input and conflicting revision), retry detail, pause, recovery, resume, both Work Groups and both Reporter summaries in order. The live reader showed consecutive indented details. History retained the source blank line before retry detail.
- Background progress reached step 11. Search, selection, resize, tab return, /status, /help and the alternate Account succeeded. Each explicit action returned to live page 1 and reopening history preserved the text and Markdown.
- `runner-art-history` and `runner-image-history` passed in eb5fe60c-5c65-4325-a798-ee11c7942cda. Both sides decoded the 2048-wide inline preview, separate small figure and local image in Direct with matching placement order. Restored reads used the latest execution and reused the warm preview. These runs preceded the multi-mode readiness fix and did not encounter the early read.
- Earlier native runs hit startup and reconnect timeouts, a false DOM value, premature saved-selector and Markdown reads, and unavailable Reporter evidence from outdated fixture data. Waited for readiness and rendered content, fixed the probe and fixture, and repeated affected checks. The isolated Reporter batch also contained the final summary.
- Chromium passed 15 focused page-history and work-pages checks with scripted transport or internal assertions, including cursor handling, navigation, resume, wrapping and controls. Native builds, JS syntax, Python parsing, LF and UTF-8 checks and git diff --check passed. No paid Provider, physical pixel comparison or other OS was exercised. Missing Runner archives or unrecorded output cannot be assessed as Hub loss by these cases.
- Windows 실제 Hub와 모의 Runner 작업으로 여덟 모드와 Art·이미지 개별 검사를 통과했다. Issue의 두 원인과 반복 횟수, 복구 순서, 두 Reporter 결과가 유지됐다. 실시간 화면에서 붙어 보이던 재시도 상세 앞의 빈 줄은 이력에서 원문대로 표시됐다. 명령과 계정 변경 후 실시간 복귀 및 이력 재열람도 통과했다.
- Chromium 15건은 모의 전송과 내부 검사를 포함한다. 실제 유료 Provider, 다른 운영체제, Runner가 기록하지 않은 과거 출력은 확인 범위 밖이다.
