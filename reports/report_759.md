# Session Report

## 1. Task Info
- Task Number: 759
- Task Title: Reduce uncached historical log display latency
- Task Title (KR): 캐시되지 않은 과거 로그 표시 지연 단축
- Summary: Measure and optimize Windows Hub history navigation while retaining bounded viewers, rich content and terminal interaction.
- Summary (KR): Windows Hub의 과거 로그 탐색 시간을 측정하고 뷰어 수 제한과 서식 및 터미널 상호작용을 유지하면서 첫 표시 속도를 개선한다.

## 2. Work Plan
- Trace sealed rows through terminal replay and viewport restoration. Extend the Windows mounted-view probe for repeated first visits, eviction, sequential browsing, hits and interrupted selections.
- Compare replay alternatives on identical inputs, implement the smallest effective change and check sealing, live output, interactions, resource ownership and recovery.

## 3. Work Summary
- PageCells already seals styled text with absolute SGR, joined soft wraps and hard line boundaries. It does not retain a reusable physical layout for a different reader width. Kept it authoritative. No additional startup, capture, checkpoint, background or mixed projection work.
- RunnerHistoryViewer now loads eligible immutable snapshots through runnerHistoryRows. It asks xterm for style attributes and Unicode widths, writes native cells into a bounded staging ring and publishes the finished rows together. Ordered text replay still handles raw restored history, warning suffixes, unsupported inputs and geometry changes during loading. The view owns cancellation, and paint after viewport restoration gates mounted reuse. No pending parser is shared. Work stays serial because wrap position, style and row order depend on preceding input. Only the selected page needs work.
- historyGlyphWidths groups visible width misses into one layout using the renderer’s measurement spans and cache. RunnerLogViewport hides incomplete views. Kept xterm for selection, search, copy, scrolling, resize and theme changes. A separate renderer or partial viewport with a later swap would duplicate those responsibilities. Both optimizations depend on xterm 6 internals because its public write path has neither bulk row insertion nor batched DOM measurement. Check the differential and mounted tests on upgrades.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md. No Runner request or retrieval changes. Updated the existing Work pages section of docs/implementation_specs/runner_terminals.md for the new loader and glyph measurement owners. Its IMPLEMENTATION_SPEC_INDEX.md route still applies. Extended tests/e2e/work-pages.spec.mjs and tests/native/webdriver/page-latency.mjs.

## 4. Validation Evidence
- Windows Tauri debug Hub with WebView2, nonactivating native probe, 80×24 cells. Ran node tools/native-probe/hub.mjs --case page-latency --producer-source with the supplied local Workspace as the fixture producer. The probe drives real mounted page buttons with synthetic DOM clicks on completed records. Input consists of synthetic resolved snapshots, plus a real fixture progress signal. This observes visible DOM and geometry across animation frames, not physical mouse or display scanout.
- Per workload, five cycles returning to live and trimming the two viewers. Ten fresh terminal opens, 25 sequential misses and ten returns after eviction across 2→3→4→5→2→3→4→2→3, then eight baseline and sixteen final alternating warm hits including 2→3→2. Five rapid trials select 4→5→3→2 across frames and check another six frames after stabilization. Final click can hit a surviving entry when intermediate loads are cancelled. Baseline and final use the same workload, with extra renderer counters and cache and scroll assertions introduced during diagnosis.
- Baseline first opens for 300 ordinary / 10,000 plain / 10,000 styled Unicode rows had median parser times 2 / 49 / 90 ms, open 6 / 7 / 5, join ≤1.4 and preparation including construction ≤1.8. Reset on misses was about 0.3 ms. First-to-last write time outside parsing was 7 / 65 / 84 ms, including mount and intervening paint. On recycled terminals this fell to 3 / 15 / 31 ms. These overlap and cannot be added to visible time. Scroll restoration was separately observed at 0.3–0.5 ms for an evicted Chromium reader.
- A Windows single-write experiment with CSS containment reduced styled miss median to 101 ms but left 87 ms parsing. Styled rapid last-click median rose to 164 ms and live write p95 to 95 ms. DOM width misses consumed about 58–63 ms at first open even with containment, explaining why short pages could be slow. Removed both experiments. A first bulk loader let partial rows reach hidden paints and produced a 1.3 s styled outlier with about 1.1 s in glyph measurement. Staging until completion prevents those partial renders.
- The staged version with scheduler.yield improved large first visits to 48.5 / 109.3 ms but live p95 was 78 ms. Choosing normal task priority between slices traded some navigation speed for lower live tails. Final Windows run passed including interrupted selections, visible top restoration, repeated stability, deletion, capacity eviction and new live progress. Probe directories under temp/native-probe were ae7a8c3f-973c-4ba7-b1de-eaa81c642247 (baseline) and ab838550-f25b-4044-aaa9-a57482ac017f (final).
- Click to correct visible content stable for two observations, milliseconds, median/p95 before → after. Tails for small groups represent maxima. Ordinary has 300 rows, large and styled 10,000 each, mixed 1,000 plus Markdown.

| Rows | Fresh | Eviction | Sequential | Warm | Rapid |
| --- | --- | --- | --- | --- | --- |
| ordinary | 56.5/82.7 → 33.8/47.2 | 14/15 → 17/28.2 | 14/16 → 17.1/32.6 | 13.9/14.1 → 14/15.4 | 53.6/64.2 → 13.1/30.6 |
| large | 129.2/162.3 → 56.1/100.5 | 84/128.5 → 47.3/62.8 | 76.6/113.4 → 41.9/62.6 | 13.9/19.9 → 14/16.4 | 13.8/116.1 → 16.3/69 |
| styled | 202.7/264.3 → 114.9/222.9 | 149.7/181.7 → 96.5/118.4 | 132/173.8 → 97.4/132 | 16.8/19.2 → 21.6/30.4 | 27.2/200.1 → 16.3/98.1 |
| mixed | 14/20.9 → 20.7/31.9 | 13.9/24.8 → 14/21.1 | 14/16.6 → 14.1/21.1 | 14.1/14.3 → 20.9/21.2 | 11.9/14.1 → 16.2/17.9 |

- First correct frame medians were 53.3 → 31.6, 123.3 → 52.5, 199.4 → 110.4 and 8.7 → 15.2 ms respectively. Warm styled and mixed and short-page misses were slower on this run. Warm medians remained 14–22 ms with zero replay. Mixed still bypassed the parser. Styled sequential p95 remains 132 ms. No stale final frame or delayed scroll was observed. Timing samples are host-dependent, with repeated new viewers in one process per build.
- Snapshot medians over ten captures in the WebView remained 0–0.3 ms, styled 0.2 → 0.3 ms. This isolates the sealing operation on a synthetic terminal. Active and background write callbacks during styled traffic were 21/54.3 → 13/24.6 ms (59 → 88 pulses). No additional processing at work completion, startup or behind inactive tabs.
- The staging ring holds at most one viewer buffer and transfers the rows by reference. Style scratch is limited to 1,024 entries and glyph spans to the viewport. Two retained viewers while browsing, one after deletion and zero after capacity reduction in both runs. DOM nodes after eviction 175 in both. Sampled WebView JS heap after styled navigation 372 → 95 MB, during busy output 247 → 308 MB and after eviction 51 → 112 MB. These are unforced GC samples, not retained or process memory bounds. Chromium independently checked disposal and collection after tab closure.
- npm run test:e2e focused on work-pages.spec.mjs and page-history.spec.mjs passed all 23 selected cases with simulated transport. Differential cells, hard and soft lines, color and attributes, combining and wide glyphs, selection before/after resize, search, palette, drag-copy, scroll, mixed interaction, inactive output, closure, rotation, replacement and restored history passed. Fixed two fixture failures by mounting terminals for selection and providing the bound replacement control with RunnerImages. Native probe build passed TypeScript/Vite and desktop checks. Verified unchanged LF, UTF-8 without BOM, scoped diff and source links.

## 5. User Verification Message
- On Windows, first display fell from 129 to 56 ms for large plain logs and 203 to 115 ms for styled Unicode. After eviction the same pages took 47 and 97 ms. Warm medians stayed within 14–22 ms. Small ordinary misses and some mixed measurements increased. Variable styled tails and dependence on xterm internals remain the main limits.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"759","task_workload_id":"58499f3ace8744f8b60e00e06086fb8f"}
<!-- TASK_END_RUNTIME_METADATA_END -->
