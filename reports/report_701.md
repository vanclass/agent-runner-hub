# Session Report

## 1. Task Info
- Task Number: 701
- Task Title: Live Runner terminal and per-execution history
- Task Title (KR): Runner 실행 단위 로그 페이지 분리
- Summary: Separate live output at ordered occurrence boundaries and show immutable history on demand.
- Summary (KR): 실시간 터미널을 첫 페이지에 표시하고 이전 실행의 로그를 메모리에 보관합니다.

## 2. Work Plan
- Reuse Tasks 696, 699 and 6832 to identify parser cuts and measure the current Hub. Verify retained positioning, then rotate before payload parsing while preserving provenance and delayed attribution. Replace aggregation and projection with bounded snapshots and a reusable history viewer. Update controls, regression coverage and specifications. Compare matched workloads and observe Windows behavior separately.

## 3. Work Summary
- RunnerPtyProvenance matches the OSC witness, launch, writer and ordered batch at work_start. Its ESC handler consumes the final ST backslash, even across writes. RunnerPages seals the old bounded PageCells ring and screen, then calls installed xterm 6's CSI 2J, 3J and H implementations synchronously before parsing payload. This private input-handler dependency preserves SGR and modes and needs rechecking on xterm upgrades. A queued erase would run too late (Task 699). The ordered parser remains serial because the next byte depends on current terminal state.
- The live terminal owns page 1. RunnerPages owns physical execution order, selection, retention and delayed links. Repeated evidence stays on the same page. Task 6832 makes this decision independent of binding. Work observations still own eligibility. Ordinary output stays visible without adding a link. No Runner producer was changed.
- Removed continuous controls and translations, semantic aggregation, RunnerPageProjection, incremental reads, mutable-row replacement and coordinated viewer writes. Retained Task 696's pre-eviction style capture. RunnerHistoryViewer materializes a selected snapshot or cold history on demand. Attachment replays retained bytes against saved occurrence keys and per-writer progress. Cold restoration remains selector based.
- Updated the Work pages contract via IMPLEMENTATION_SPEC_INDEX.md and the affected Hub fixtures. The AgentRunnerHub policy index required no retrieval or request-path change.

## 4. Validation Evidence
- Chromium with simulated transport — npm run test:e2e for work-pages, runner-pty-provenance, page-history, log-viewport, pty-viewport and runner-attachment passed 56/56 (63e49dd6-72ae-42a9-baf9-10a97b5ce92d). Includes fragmented ST, delayed binding, bad commit, writer scope, A/B/resumed A/C, journal replay, off-tab input, selection, styled eviction, search, copy, drag and follow. A styled wide-glyph wrap exposed one spurious padding space. Shared the reflow width calculation with selection. After also capturing visible rows below a repositioned cursor, work-pages passed 22/22 (d91f28ca-2155-49e7-80df-e14adf20966b).
- Windows Hub — used test:native:probe with isolated staged Runner source. Initial tests omitted the writer's Hub opt-in, timed out on startup or lacked pages. Enabled hub_presentation on the Hub fixtures and extended the startup wait. In db9765e7-8ec6-4cd0-b396-d3d28a241680, runner-work-pages and runner-page-history passed. Real retained output through ConPTY separated interrupted and resumed work, restored the exact historical page on WebView replacement and received further live output. Cold restart restored one selector in each of five modes. These scripted inputs use a real Hub, without live provider work.
- The first live coverage check in that run kept scroll 153 visible while its index moved from 76 to 73 during eviction. That attempt also reported foreground activation at teardown. A separate marker check sampled across a line append (76 versus 75). Read marker and index together and compare retained content and marker alignment across appends.
- npm run test:i18n passed 3/4. Its global catalog check reports pre-existing ProjectSettingsScreen Multi text, project.adapt and eight hubLog.view keys, outside the changed terminal labels. No unrelated localization changes.
- Final Windows run 1fdc3a38-4c9b-4f06-b72e-c4df250cc02e built the Hub and passed runner-live-coverage and runner-work-pages. The real WebView sampled 293 frames with all 12 updates, 0 blanks, 0 shifts and 0 scrollbar resets. Both the marker and viewport moved from row 76 to 74 while showing scroll 154. The tail continued through progress, append and explicit return to latest. The navigation case verified recovery, no resurrection of the deleted page, and separation of the next live payload. These are frame samples, not a guarantee against all flicker.
- Performance fixture — one mounted active Hub Runner tab with simulated transport, Chromium, 1 worker, 3 fresh runs per variant. After one bound warmup, sent 200 batches of 50 styled log rows paced by animation frames and waited for end199. Measured CDP Performance ProcessTime deltas and post-GC JSHeapUsedSize. The first isolated baseline setup lacked preview_formats.json and was repaired from HEAD. Used ce181744 and the same locked dependencies. Removed the one-shot measurements and temporary source after testing.
- After compilation, baseline 82f81432-be68-4682-af7e-2d9a78ed7fa4 used 4.524, 4.219, 4.478 CPU seconds. Refactor 7537ba34-59be-45bd-b087-631f7d1e123c used 2.812, 2.618, 2.755. Median dropped 38.5% and median final JS heap fell 27.44 to 25.09 MB (8.6%). After the wrap and cursor fixes, ba092e17-975c-4d0c-b625-d54c20dc758d used 3.018, 1.703, 1.878 CPU seconds and median 25.07 MB. Host load varied. These renderer results measure neither native whole-process memory nor inactive-tab CPU.
- Verified the Work pages route, viewer and test references, LF preservation, Korean tuning comment and git diff --check. TypeScript and Vite passed in native builds.

## 5. User Verification Message
- Run A, B, resume A, then C. Pages 1–4 should show C, resumed A, B and original A. While reading older output, check that the same rows remain visible as new work arrives. Select page 1 to return to the running terminal.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"701","task_workload_id":"fd549e45ad914e8292fd0310cee199c4"}
<!-- TASK_END_RUNTIME_METADATA_END -->
