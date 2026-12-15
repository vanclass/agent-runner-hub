# Session Report

## 1. Task Info
- Task Number: 746
- Task Title: Preserve verified Runner log content across terminal reflow
- Task Title (KR): 터미널 크기 변경 시 검증된 러너 로그 콘텐츠 유지
- Summary: Separate page attribution and resource lifetime from transient terminal rows while preserving genuine write invalidation.
- Summary (KR): 페이지의 출처 검증과 리소스 수명을 임시 터미널 행에서 분리하고 실제 덮어쓰기 시 무효화 동작을 유지한다.

## 2. Work Plan
- Trace xterm resize, replay coverage, page cell capture, content receipts and image release. Reproduce live placement loss through the presentation path.
- Preserve logical ownership during reflow and rebind physical write detection. Keep source checks, conservative replay handling, page limits and cleanup intact.
- Exercise mixed content, pending ranges, scrolling, retained pages and invalidation in focused browser tests. Check Windows desktop coverage and update the implementation specification.

## 3. Work Summary
- Confirmed root cause. xterm 6 uses cell writes, copies and row resizes during reflow. The live replay observers classified them as overwrites. The resize callback also explicitly discarded open, pending and retained witnesses. PageContent used those same marker lifetimes to reject receipts, which removed rich blocks and could release image placements.
- RunnerTerminalPresentation now brackets the source terminal fit through RunnerPtyProvenance. RunnerReplayRows checks the old spans, removes write observers during synchronous reflow, verifies ordered hard-line identities at the tracked starts and watches mutable continuations again. Unmanaged resize without a verified mapping stays conservative. Open isolated writes use xterm cursor-line reflow and resume at the new append point.
- RunnerPages and PageContent keep source addresses, committed hard-line cuts, validity and release callbacks together. The page has no xterm marker dependency for placement. PageCells leaves a split logical line in the terminal until it can capture the complete line. Real writes, including identical glyphs, still invalidate live evidence. History sealing, resource limits, retrieval scheduling and image protocols are unchanged.
- Updated the existing Work pages and Ordered PTY provenance and replay sections of docs/implementation_specs/runner_terminals.md. The existing IMPLEMENTATION_SPEC_INDEX.md routes still point to the affected src/hub owners and tests/e2e/work-pages.spec.mjs and runner-pty-provenance.spec.mjs. Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. Its retrieval policy did not apply because no request or retrieval path changed.

## 4. Validation Evidence
- Windows desktop terminal-geometry passed in the checkout-built Tauri/WebView2 app with installed Runner and ConPTY. The first WebDriver session failed to connect and the fixture forced its owned process to stop and released its listener. A fresh session exposed a stale probe reading fit state from RunnerSession, mixing two resize traces. Corrected tests/native/webdriver/mounted-runner.mjs to observe RunnerGeometry and reran unchanged receipt assertions. Final evidence under temp/native-probe/20387858-5ade-4f97-91f0-7d70bffad083/terminal-geometry/evidence.json confirms resource release, horizontal and vertical fits, reattachment and OS maximize/restore from 86×25 to 151×30 and back with selection preserved.
- The native probe exercised ordinary command output. It did not observe a real mixed publication during desktop fits. Rich formatting, generated image lifetime and mixed-reader scrolling during native ConPTY traffic and OS maximization remain unverified on WebView2.
- Windows x64, Node 24.19.0, project Playwright Chromium with simulated PTY/control transport, production xterm 6 and the mounted React reader. Before the fix, Result was rendered and then the h1 disappeared on the first presentation fit. A narrower mid-line reproduction also lost 17 continuation cells. Both reproductions pass after repair.
- The mounted mixed case exercised one-column and one-row changes, repeated widths of 44 to 180 columns, viewport sizing, active tool output and a fit after returning to a retained page. Three heading levels, long Korean and emoji text, table, nested emphasis, code, quote, structured cards and two generated images kept their order. Blob URLs and read counts were unchanged. Follow stayed at the bottom and Home stayed at the top through resize and append.
- Focused npm run test:e2e on work-pages.spec.mjs, runner-pty-provenance.spec.mjs and pty-viewport.spec.mjs passed 68 distinct cases. The first invocation reached its 120-second suite deadline with 20 passes. Running only the 48 outstanding cases with a longer suite deadline passed all 48. Coverage includes pending and delayed ranges, a same-glyph continuation rewrite, invalid anchors, gaps, replacement, replay compaction, retention, deletion, image capacity and cleanup.
- TypeScript no-emit, git diff --check, existing specification links and heading checks passed. Reviewed source-to-spec ownership and the preserved replay, resource and pruning paths separately. Modified text retained LF without BOM and the Korean comment in runnerPageCells.ts was unchanged and readable.

## 5. User Verification Message
- Verified Markdown, structured output and two images survived live xterm reflow in Chromium, including a return to a retained page. The Windows desktop probe passed geometry and selection checks with ordinary output. A real mixed-output session during Windows maximize and restore remains unobserved.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:0be38f34e9abaf6d5ad71d383bd8f33a3e4e5b7ce942b70fdbeba24c1e48b52c","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `src/hub/RunnerTerminalPresentation.ts`, `tests/e2e/work-pages.spec.mjs`
- Resolver outcome: RESOLVED
- Resulting revision: `ddf1f7baee32bf623b7aeb0f31aa402cebcf54a8`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:0be38f34e9abaf6d5ad71d383bd8f33a3e4e5b7ce942b70fdbeba24c1e48b52c","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"746","task_workload_id":"60a2b7a29b864971894bead52001df24"}
<!-- TASK_END_RUNTIME_METADATA_END -->
