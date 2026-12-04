# Session Report

## 1. Task Info
- Task Number: 430
- Task Title: Reconcile Runner terminal replay with retained PTY provenance
- Task Title (KR): 보존된 PTY 출처 정보를 활용한 Runner 터미널 재생 조정
- Summary: Integrate Runner Task 6477 into the Hub terminal and verify Claude automatic resumption in the displayed Hub.
- Summary (KR): Runner Task 6477 계약을 Hub 터미널에 통합하고 실제 Hub 화면에서 Claude 자동 재개를 확인한다.

## 2. Work Plan
- Trace controlled Runner launch, native PTY delivery and the tab-owned xterm lifetime against the installed Runner contract.
- Correlate ordered provenance with parser completion and retained output. Establish which replay can be suppressed while preserving terminal state and missing history.
- Update the terminal specification and run focused tests and the installed Runner native Hub probes. Record Activity, geometry and output observations separately.

## 3. Work Summary
- The controlled Windows launch assigns a fresh OSC 6975 stream ID and passes the verified Runner Workspace to the tab with the first PTY batch. The xterm parser observes range, end and commit frames in order. A split ST becomes eligible only after its backslash parses. Coverage keys use the full owner and binding maps, publication identity and Unicode code point interval.
- The tab's presentation retains markers and row identities across process replacement. Row mutation, sharing, eviction, buffer reset and resize without verified remapping retire the corresponding proof. A new tab identity starts with separate coverage.
- The existing VT parser receives every byte. Hub compacts only fully covered, settled, independently placed replay spans that are entirely in normal ConPTY scrollback. It preserves the live screen, relative and saved cursor, ANSI state, wrapped groups and the order of surviving rows. It defers compaction during history navigation or selection. Replay that still occupies the live screen can remain visible. Missing, partial, unplaced, evicted and uncertain output stays available.
- Suppression inside the live viewport would require an ordered Runner contract for omitting an already covered projection while preserving the retiring writer's cursor, wrapping and style effects. The current contract provides placement and receipts for rendered bytes.
- Updated the existing terminal specification and its index with the controlled launch, replay and verification boundaries. The focused tests use the existing Hub browser, ConPTY and native probe owners.

## 4. Validation Evidence
- **Original missing Activity.** The nonactivating Windows `claude-quota-resumption` probe observed the displayed Paused line with Auto Resume, let the existing controlled capacity fixture advance its due request, and observed the resumed `Agent: Main` Activity before releasing the scripted Claude messages. The original incident remains unverified.
- **Original geometry suspension.** The displayed `terminal-geometry` regression exercised the installed controlled Runner through both size axes and an expired transition. Hub qualified the native size, fitted the same xterm, received `recovered`, and continued to display terminal command output. The Claude fixture observed stable 86-by-18 geometry through resumption. A live quota suspension combined with a resize remains unverified.
- **Original post-resumption output.** Hub report 426 placed the reported cutoff before quota suspension. The installed Runner's exact controlled Claude test passed again. Through the native bridge in the displayed Hub, the same fixture retained pre-suspension output, the resumed command, the assistant reply, the Turn result, completion progress and the completion line once each in order. The displayed check reached the assistant reply in scrollback and returned to the completion line. Quota, scheduler time, SDK messages and completion were controlled. The original live-account incident remains unverified.
- **Native transport and replay.** Runner's ordered-frame test passed with the pinned Windows ConPTY provider. `runner-replay-provenance` confirmed two ordinary controlled launches with distinct stream IDs in the same Hub tab and real OSC commit callbacks. The isolated journal exercised real Runner live publication and replay through distinct ConPTYs, the Hub native bridge and the same mounted xterm. Two distinct publications with identical text remained twice, two covered replay rows were removed, and the history-only record appeared once. The surviving cells retained their ANSI color, subsequent styled output remained correct, and the native and xterm cursor both reached column 12, row 19 on the tested zero-based grid.
- **Focused Chromium.** Six tests passed on the final sources. They covered fragmented UTF-8 and OSC ST, writer and batch settlement, exact coverage and workspace scope, distinct identical publications, incomplete and unplaced output, shared rows, scrollback eviction, resize and wrapped replay. Existing tests also exercised styled tab history across restart and ordered geometry. The TypeScript/Vite build, ordinary Windows library check and `git diff --check` passed.
- **Evidence boundaries.** The genuine Direct replay attempt stopped before submission with `DIRECT_WORKING_PATH_INVALID` on the saved root. The native replay case moved to the isolated journal to exercise actual installed writer bytes. The displayed Claude case uses the installed fixture's scheduler and rendering path with an owned native PTY and WebView. The genuine Provider quota path and the original incident are outside that evidence.
- **Artifacts.** The displayed Claude and geometry observations and renderer captures are under `temp/native-probe/e1d3d80e-70e8-41f3-af43-95364a79f67c/`. The final native replay probe evidence is under `temp/native-probe/683ac257-7250-4fc8-8c2e-835f4d368273/`. The focused Chromium report is under `test-results/web-app/a7761574-681c-4594-9f46-5272f1e84441/report/`.

## 5. User Verification Message
- The displayed Windows Hub showed Paused Activity, automatic resumption into Main Activity, the Claude answer and completion using the controlled quota fixture. Real-account quota behavior and reproduction of the original event remain unverified. Fully covered replay is compacted when its rows safely enter scrollback. Replay with unverified coverage or terminal effects stays available.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"430","task_workload_id":"a13a424e9d7f48318e76aa46fc601886"}
<!-- TASK_END_RUNTIME_METADATA_END -->
