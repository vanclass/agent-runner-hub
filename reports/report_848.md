# Session Report

## 1. Task Info
- Task Number: 848
- Task Title: Trace suspended Task history through Hub cold recovery
- Task Title (KR): Hub 재시작 시 일시 중단된 작업의 터미널 기록 복구 추적
- Summary: Locate and repair confirmed Hub losses between Runner replay and the visible terminal while preserving recovery guidance and coverage warnings.
- Summary (KR): Runner 재생부터 화면 표시까지 기록 누락 지점을 추적하고 복구 안내와 경고를 유지하며 확인된 Hub 결함을 수정한다.

## 2. Work Plan
- Compare Workspace report 7197 and Task 7186 evidence with Hub recovery, stream attachment, page and viewport owners.
- Exercise isolated Windows cold recovery with complete and incomplete multiline history. Compare receipts, bytes, markers, cells and visible scrolling through settlement.
- Repair only a demonstrated Hub divergence and repeat affected checks. Record gaps separately from fixture results.

## 3. Work Summary
- Confirmed a race in src/hub/RunnerPages.ts. RunnerRecovery.adopt negotiated replay_history=true. The first live work_start followed the replay commit while recovery was busy. With a PageCells capture but no live page, opening called start, which disposed the capture and erased both xterm screen and scrollback. The following recovery summary and suspension guidance then occupied the emptied terminal.
- RunnerPages now joins the existing binding read for a pending Task and reuses the capture only for a matching repository namespace, Task number and workload. Receipt-first and boundary-first paths initialize the same page. Late incomplete coverage still marks the page and retains the independent warning. No Runner changes, storage, replay requests or production waits were added.
- Added focused renderer coverage in tests/e2e/work-pages.spec.mjs and Windows cases in tools/native-probe/hub.mjs using tests/native/webdriver/{task-recovery-bootstrap.py,task-recovery-toast.mjs,mounted-runner.mjs}. Updated the existing Work pages section in docs/implementation_specs/runner_terminals.md to explain ordering. Its IMPLEMENTATION_SPEC_INDEX.md route remains valid. Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No Runner request contract changed.

## 4. Validation Evidence
- Workspace report 7197 reconstructed Task 7186 sequences 1–1772 as 885 committed outputs, 2,396 lines and 137,543 UTF-8 bytes with an interrupted activation. Runner's writer, Windows ConPTY and standalone xterm retained the projection. The incident receipt, original stream and Hub rendering were unavailable. Task 7186 was not modified, resumed or finalized.
- Native acceptance used Windows 11 Pro x64, an isolated Tauri debug Hub with WebView2, ConPTY and authenticated Local Control. The project native probe staged Runner d751e4eb487bcdcba01bce20b0fa596a5b45f372. A scripted capacity failure suspended a fixture Task. Runner's publication queue seeded synthetic styled text matching the reconstructed counts, with an explicit coverage gap for the incomplete case. Each first Hub exited cleanly before restart. New Runner sessions recovered the same workload automatically without a new instruction. Work stayed suspended in weekly_reset_waiting. The receipt had no automatic_work_started value, so the observation relies on workload state and guidance.
- Before repair, task-suspended-incomplete (Hub PID 4932 → 23236) delayed the fixture control reply five seconds to expose the PTY-first order. Both native output at RunnerProcessOutput.receive and forwarded xterm input contained the same 877,985 bytes including framing, all markers in order. OSC 6975 reached 885 replay ranges and xterm baseY 2,376. The matching live opening arrived before the reply. Final baseY was 5 with no markers despite recovered/incomplete, progress completion, /resume and User action required. The renderer test independently lost all 42 rows at that cut.
- After repair, the same delayed case (25552 → 33808) passed. Input equaled forwarded bytes (878,035). The opening again followed 885 ranges while busy, with no live page. Eight commits were observed. baseY advanced from 2,376 to 2,402 and the incomplete warning remained visible. Ordinary task-suspended-observed (448 → 19128) passed with recovered/displayed, observed coverage, no partial warning, 877,955 identical bytes and eight commits. The receipt arrived after 67 ranges and the opening after 885. baseY advanced from 2,376 to 2,400.
- Both requested replay and retained 2,396 ordered markers exactly once on page 1 through completion and suspension guidance. Scrolling exposed Record 0000, 1198 and 2395 in visible WebView rows. Parsed rows 1, 1199 and 2396 retained bold RGB 10937249. Repeated after switching to Single Entry and back and resizing from 86×20 to 100×26 (partial) and 86×22 to 100×28 (ordinary).
- Initial plain console fixtures emitted only 10 replay ranges or unexpected incomplete coverage. Replaced them with isolated committed publications and matching submitted input. The first large scroll check passed but resize timed out until the fixture propagated Hub presentation and used the native window show and fit path. A scratch writer trial exceeded its close timeout and held file handles. Removed its temporary output after exit. Both corrected coverage projections independently matched the target counts. The early receipt renderer expectation now includes the existing warning on a sealed partial page.
- TypeScript and nine focused Chromium checks passed, covering both receipt orders, separate work, attachment, replacement, parser and cold recovery. Native run 06cba3b3-c28c-40b7-94cc-2242f9e950e2 exercised the two cases above and existing page and cold restart checks.

## 5. User Verification Message
- The reproduced blank-history symptom is resolved. All four Windows cases passed, including runner-work-pages and task-suspended-cold. The exact cause of the original Task 7186 incident remains unverified because its restart-time PTY and rendering were not captured. The delayed reply and seeded history were fixture controls only.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"848","task_workload_id":"0be91bc4860d4217866b35f1c7af4547"}
<!-- TASK_END_RUNTIME_METADATA_END -->
