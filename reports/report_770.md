# Session Report

## 1. Task Info
- Task Number: 770
- Task Title: Mixed output following and WebView2 memory under Runner rotation
- Task Title (KR): 혼합 출력 자동 스크롤 수정 및 러너 교체 시 WebView2 메모리 조사
- Summary: Verify search and reading intent during preview resizing and measure resource lifetimes across repeated parallel work in an isolated Hub.
- Summary (KR): 미리보기 크기 변경 중 검색과 읽기 위치를 검증하고 격리된 허브에서 병렬 작업을 반복하며 리소스 수명을 측정한다.

## 2. Work Plan
- Trace viewport and retention owners and reproduce the staggered resize through integrated search before changing intent handling.
- Exercise overlapping local producers in a disposable Windows Hub. Compare retained occupancy, process and heap samples through rotation, then isolate cleanup effects.
- Correct evidenced defects at their owners, rerun affected scenarios and separate remaining uncertainty from verified results.

## 3. Work Summary
- Reproduced the geometry defect in the integrated Hub. MixedOutput records keyboard movement synchronously and expires unused upward-wheel intent on the next frame or detach. MixedSearch signals a reveal through RunnerLogSearch.attach only when it changes the offset. PageContent.scrollTop remains the saved position. Refresh and panel visibility have no scroll authority. Preserved pointer selection, latest controls, observer teardown and the existing one-pixel tolerance.
- Corrected a separate lifetime defect in HubLogCapture. Previously the Hub retained strings for every session's last connection and seen events indefinitely, even after the weak identity map lost its keys. Deduplication now follows weak session and event-owner keys. A rebind shares state, a replacement starts fresh, and command receipts retain their generation and ID semantics. Kept the actual Hub log and Work history intact.
- Extended the staggered viewport regression and log rebind/replacement test. Supplied the missing recovery object in the log fixture. No changes to Runner production, resource limits, page eligibility, presentation scheduling, styling or background processing.
- Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md. No request or retrieval policy change applied. The existing runner_terminals.md and hub_preferences.md descriptions remain accurate.
- No specification impact. docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md routes to runner_terminals.md and hub_preferences.md. The existing ownership, viewport behavior and retention descriptions still apply to src/hub/{MixedOutput.tsx,mixedSearch.ts,runnerLogSearch.ts,HubLogCapture.ts} and tests/e2e/{work-pages,hub-log}.spec.mjs. Corrected a regression and private deduplication lifetime without moving an owner or changing the log contract. Verified LF, UTF-8, no BOM, untouched bytes against the original Git blobs and git diff --check.

## 4. Validation Evidence
### Integrated scrolling
- Before the fix, Chromium 8514bcfd passed with search closed but failed with an empty query (307 px gap) and an absent query. The fixture first grows a preview to 900 px, shrinks to 750 px, resolves layout, then grows a later preview to 330 px. The browser can queue the clamp before ResizeObserver. Treating any open panel as an instruction to scroll caused the historical position to be saved.
- Afterward all three cases followed within 2 px through the resize and another 30 lines. Also tested unused wheel intent, moving to the next match, growth and output at that position, Escape, End and Home. The Chromium harness exercises the mounted Hub with simulated PTY/control, separate from native evidence below.
- 5abcd7df passed eight assertions but timed out at suite teardown under native build load. A longer suite deadline in fc4dc155 yielded 11 passes and exposed a missing recovery field in the log test double. Corrected the fixture. 2194295c passed 14 including wheel/submission, protected rotation, capacity, rich order, log and standby paths. Final 0d838e95 passed 14 including log capture, replacement, failed close, promotion, incremental chunks, closed-tab updates, mixed selection, copy, chart, image bounds and search. These sets overlap. TypeScript no-emit passed.
- Reused Tasks 761 and 766 for projection and style evidence. No change to chunking, receipt sealing, row loading, background suppression, CSS or mutation observation. No new scan of output on scroll. The search callback runs only on actual reveal and the animation callback is a one-shot input expiry. The independent native mixed-resize build a18820db passed during setup before the final source build.

### Native method
- Two separate isolated nativeSuite runs, each one Windows Hub with disposable storage and profile, one WebView2 document, ConPTY and the existing staged Task recovery producer from Workspace aab38a25d. No shared Hub, Provider, account, user history, renderer reset, forced GC or production hooks. Temporary case staged only the producer fixture and read mounted owners via WebDriver. The second case uses a focusable window for the subsequent physical checks. Both start nonactivating.
- Counts refer to independent synthetic local jobs. Each starts its own work identity via the page fixture, writes and verifies a PNG by SHA-256, computes variable block digests, publishes through the console, journal and generated-image observer and emits a completion boundary. After finishing it reports session_ready through Local Control Work evidence. No edits to Hub settlement, retention or resources. Samples check completed records rather than counting commands as successes. This exercises presentation and lifecycle, not full paid TaskRun execution.
- Per job, a styled input card, 240/420/600/780 digest rows, progress, Markdown heading, table, Python block, 55 list items, one inline and one completion placement for the same image. Three repeating bar-chart PNG designs with distinct per-task files, 960×540 / 668532 B, 1120×630 / 909684 B, 1280×720 / 1187939 B. Active decode verified through naturalWidth. Background registration does not imply decode. Structured interactive charts tested separately in Chromium because the native producer emits agent_message and generated_image.
- Initial single job then eight overlapping jobs. Four tabs reused, three finished tabs parked idle, one finished tab replaced each later batch after starting the next two jobs. Five jobs per subsequent batch, staggered finishes, foreground and background output, selection switches and page 2 then 1 on even batches. 13 retirements during rotation. At 74 completions, tab totals 15/14/14/14, three idle singles and 14 single-use rotating tabs including the last. Four further jobs on tab one with peers idle, then controls and five more with only that tab open (24 total). Normal standby remained enabled.
- At each boundary sampled only WebView2 browser children of the owned Hub and renderer children of those browsers using CIM, then Get-Process StartTime FILETIME, PrivateMemorySize64 and WorkingSet64. WebDriver observed performance.memory.usedJSHeapSize, document elements, sessions, pool, records, history, reads, URLs, placements, capture, pending spans and presentation frames. WeakRefs sampled without retaining objects between observations. Sequential samples include jitter, shared UI and normal collection. No renderer cost assigned solely to one tab.

### Before log correction
- Probe 56925e14, Hub 32280 → browser 38704 → renderer 9816 created 134418333483053487 FILETIME. Sole renderer throughout 35 samples. 209 s from initial to 74 jobs, 381 s through controls. The baseline already contained the scroll correction.

Times UTC on 2026-12-15. Memory columns in MiB. N counts completed jobs except active samples which include in-flight jobs. Sessions exclude standby, with one pooled at batch ends. Images show inventory entries, placements and current inventory URLs. Pending shows open spans and image operations. Old counts sampled sessions and pages outside current tab records that still dereferenced, including replacement or cleanup transitions.

| UTC | Boundary | N | Tabs / pages / complete | Commit / WS / JS | DOM | Images | Pending | Old S / P |
|---|---|---:|---|---|---:|---|---|---|
| 18:36:15 | initial | 0 | 0 / 0 / 0 | 44.5 / 88.7 / 7.4 | 71 | 0 / 0 / 0 | 0 / 0 | 0 / 0 |
| 18:36:44 | first done | 1 | 1 / 1 / 1 | 90.7 / 152.4 / 19.1 | 1117 | 1 / 2 / 1 | 0 / 0 | 0 / 0 |
| 18:37:37 | active1 | 9 | 8 / 9 / 1 | 158.8 / 216.9 / 57.3 | 1915 | 9 / 18 / 1 | 8 / 1 | 0 / 0 |
| 18:37:44 | end1 | 9 | 8 / 9 / 9 | 122.0 / 176.4 / 41.8 | 1566 | 9 / 18 / 2 | 0 / 1 | 0 / 0 |
| 18:38:15 | end4 | 24 | 8 / 21 / 21 | 204.4 / 262.0 / 70.3 | 847 | 21 / 42 / 8 | 0 / 1 | 0 / 0 |
| 18:38:33 | end6 | 34 | 8 / 29 / 29 | 166.7 / 226.7 / 61.0 | 1574 | 29 / 58 / 8 | 0 / 0 | 0 / 0 |
| 18:38:59 | end9 | 49 | 8 / 41 / 41 | 212.5 / 272.6 / 81.9 | 1212 | 41 / 82 / 8 | 0 / 0 | 0 / 0 |
| 18:39:09 | end10 | 54 | 8 / 44 / 44 | 243.0 / 301.9 / 104.5 | 1567 | 45 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:39:17 | end11 | 59 | 8 / 44 / 44 | 241.7 / 300.3 / 85.9 | 1927 | 49 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:39:20 | active12 | 64 | 8 / 44 / 39 | 256.4 / 314.6 / 99.2 | 1202 | 53 / 88 / 7 | 5 / 2 | 1 / 5 |
| 18:39:27 | end12 | 64 | 8 / 44 / 44 | 248.9 / 307.3 / 103.4 | 852 | 53 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:39:35 | end13 | 69 | 8 / 44 / 44 | 245.1 / 300.8 / 91.3 | 1209 | 57 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:39:44 | end14 | 74 | 8 / 44 / 44 | 253.1 / 310.1 / 78.8 | 1569 | 61 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:40:01 | idle | 74 | 8 / 44 / 44 | 170.6 / 229.6 / 69.6 | 1576 | 61 / 88 / 8 | 0 / 0 | 0 / 0 |
| 18:40:27 | single3 | 78 | 8 / 44 / 44 | 191.5 / 250.0 / 77.8 | 1570 | 65 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:40:35 | single idle | 78 | 8 / 44 / 44 | 210.0 / 264.8 / 90.8 | 1574 | 65 / 88 / 8 | 0 / 0 | 0 / 0 |
| 18:40:49 | deleted | 78 | 8 / 8 / 8 | 210.4 / 265.4 / 93.5 | 1579 | 65 / 16 / 2 | 0 / 0 | 0 / 36 |
| 18:41:13 | restart | 78 | 8 / 8 / 8 | 200.1 / 255.7 / 64.7 | 1579 | 51 / 14 / 2 | 0 / 0 | 1 / 0 |
| 18:41:28 | close7 | 78 | 1 / 1 / 1 | 182.8 / 238.4 / 33.1 | 1488 | 19 / 2 / 2 | 0 / 0 | 3 / 3 |
| 18:41:47 | settled | 78 | 1 / 1 / 1 | 183.0 / 238.6 / 33.2 | 1488 | 19 / 2 / 2 | 0 / 0 | 3 / 3 |
| 18:42:22 | alone4 | 83 | 1 / 6 / 6 | 143.7 / 191.4 / 33.2 | 1850 | 24 / 12 / 2 | 0 / 1 | 0 / 0 |
| 18:42:36 | retirement check | 83 | 1 / 6 / 6 | 144.6 / 192.6 / 25.7 | 1854 | 24 / 12 / 4 | 0 / 0 | 0 / 0 |

### After log correction
- Probe edb6fb5d, Hub 24388 → browser 33872 → renderer 31656 created 134418338105363697 FILETIME. Sole renderer throughout. 159 s to 74 jobs, 325 s through controls. The first tab existed before the initial observation in this focusable build.

| UTC | Boundary | N | Tabs / pages / complete | Commit / WS / JS | DOM | Images | Pending | Old S / P |
|---|---|---:|---|---|---:|---|---|---|
| 18:43:43 | initial | 0 | 1 / 0 / 0 | 44.5 / 91.3 / 8.8 | 143 | 0 / 0 / 0 | 0 / 0 | 0 / 0 |
| 18:44:01 | first done | 1 | 1 / 1 / 1 | 83.8 / 145.4 / 20.0 | 1118 | 1 / 2 / 1 | 0 / 0 | 0 / 0 |
| 18:44:27 | active1 | 9 | 8 / 9 / 1 | 166.3 / 229.6 / 48.9 | 1913 | 9 / 18 / 1 | 8 / 2 | 0 / 0 |
| 18:44:34 | end1 | 9 | 8 / 9 / 9 | 124.3 / 185.2 / 34.7 | 1566 | 9 / 18 / 2 | 0 / 1 | 0 / 0 |
| 18:45:00 | end4 | 24 | 8 / 21 / 21 | 197.6 / 260.8 / 56.9 | 847 | 21 / 42 / 8 | 0 / 1 | 0 / 0 |
| 18:45:16 | end6 | 34 | 8 / 29 / 29 | 255.5 / 319.1 / 74.3 | 1572 | 29 / 58 / 8 | 0 / 0 | 0 / 0 |
| 18:45:40 | end9 | 49 | 8 / 41 / 41 | 260.7 / 325.3 / 94.8 | 1212 | 41 / 82 / 8 | 0 / 0 | 0 / 0 |
| 18:45:49 | end10 | 54 | 8 / 44 / 44 | 251.8 / 316.7 / 97.8 | 1565 | 45 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:45:57 | end11 | 59 | 8 / 44 / 44 | 267.3 / 328.6 / 87.5 | 1927 | 49 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:46:00 | active12 | 64 | 8 / 44 / 39 | 246.9 / 308.4 / 72.0 | 1201 | 53 / 88 / 8 | 5 / 2 | 0 / 0 |
| 18:46:06 | end12 | 64 | 8 / 44 / 44 | 258.4 / 320.4 / 88.9 | 850 | 53 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:46:14 | end13 | 69 | 8 / 44 / 44 | 258.9 / 320.8 / 98.3 | 1209 | 57 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:46:22 | end14 | 74 | 8 / 44 / 44 | 268.1 / 329.9 / 92.0 | 1570 | 61 / 88 / 8 | 0 / 1 | 0 / 2 |
| 18:46:39 | idle | 74 | 8 / 44 / 44 | 174.8 / 236.5 / 69.6 | 1574 | 61 / 88 / 8 | 0 / 0 | 0 / 0 |
| 18:47:03 | single3 | 78 | 8 / 44 / 44 | 187.2 / 248.3 / 71.3 | 1570 | 65 / 88 / 8 | 0 / 1 | 0 / 0 |
| 18:47:11 | single idle | 78 | 8 / 44 / 44 | 201.4 / 262.0 / 87.3 | 1574 | 65 / 88 / 8 | 0 / 0 | 0 / 0 |
| 18:47:25 | deleted | 78 | 8 / 8 / 8 | 201.7 / 262.4 / 90.0 | 1579 | 65 / 16 / 2 | 0 / 0 | 0 / 36 |
| 18:47:49 | restart | 78 | 8 / 8 / 8 | 197.7 / 258.7 / 69.5 | 1579 | 51 / 14 / 2 | 0 / 0 | 1 / 0 |
| 18:48:03 | close7 | 78 | 1 / 1 / 1 | 158.0 / 219.9 / 34.0 | 1488 | 19 / 2 / 2 | 0 / 0 | 1 / 1 |
| 18:48:21 | settled | 78 | 1 / 1 / 1 | 158.1 / 220.1 / 34.1 | 1488 | 19 / 2 / 2 | 0 / 0 | 1 / 1 |
| 18:48:55 | alone4 | 83 | 1 / 6 / 6 | 148.1 / 209.4 / 34.7 | 1850 | 24 / 12 / 2 | 0 / 1 | 0 / 0 |
| 18:49:08 | retirement check | 83 | 1 / 6 / 6 | 152.2 / 212.7 / 26.5 | 1854 | 24 / 12 / 4 | 0 / 0 | 0 / 0 |

### Comparison
- After default capacity was reached, batches 10–14 held eight assigned sessions, four long-lived tabs at ten pages each and four singles. The 36 historical snapshots held about 21.5k styled rows. The shared cache stayed at eight current inventory URLs at those endpoints, with one image operation still outstanding. Endpoints are more comparable than startup but mix changing live row counts, periodic history use and gallery metadata. Only the first two tabs were regularly viewed, so URL counts do not imply all images were decoded.
- Over jobs 54→74 the pre-change commit went 243.0→253.1 MiB (+0.50 MiB per job, +2.52 per replaced tab), final 251.8→268.1 (+0.82 per job, +4.08 per tab). These denominators describe the same interval, not isolated causal effects. Neither trace was monotone. Heap fell over that interval in both. At 74 and 16 seconds without input, commit fell to 170.6 and 174.8 MiB and heap to about 69.6 in both. The final two weakly observed retired pages were no longer reachable then. Similar occupied memory and variability in excess of the difference give no demonstrated process-level savings from log deduplication.
- The first eight-way overlap and later five-way overlaps used regular standby replenishment. No pending spans at completion samples, no outstanding presentation frames in the samples and no pending Hub log writes at the sampled ends of rotation. At job 74, the mounted pages had one listener and background pages had zero. The two runs each reported 310 log records with 61 inventory entries and zero pending mixed fragments on all current sessions. Seven page 2 visits per run returned to page 1. These are boundary checks, not continuous tracing.
- Individual controls are sequential, not additive savings. At 78 jobs, removing eligible earlier pages in the four long-lived tabs cut placements from 88 to 16 and current inventory URLs from eight to two without shrinking the gallery. At 13 s the 36 removed pages still dereferenced. By the restart sample they no longer did. Restart of tab two changed the Runner identity under the same tab, kept its page, and reduced inventory from 65 to 51. A retired session and one detached placement remained observable at that point. Closure of seven peers left one session plus standby, 19 inventory items and two placements. Three old sessions before and one after were still observable after about 31 s. Further ordinary work tested whether these were persistent.
- The memory observations include simultaneous JS, DOM, image, native layout and allocator effects. Falling heap and disappearing weak targets with higher residual process commit are consistent with reuse or delay. No attribution of the residual to one allocator, no forced collection, no periodic restart and no dropped output. Native image and GPU bytes were not directly instrumented. Width checks and placement/URL counters are narrower than pixel or allocation traces.
- The reported ~1.60 GiB after roughly nine hours was not reproduced. Both traces entered a fluctuating range at fixed page and preview occupancy and dropped after idle. This is short-run stabilization, not proof of an upper bound or of a nine-hour fix. A matching long trace needs comparable elapsed idle, actual output volume and image sizes, protected-page and per-session inventory counts, log and Work counts, synchronized process identities, heap retaining paths and native allocation/decoded-image traces at successive matched occupancies. No evidence supports changing retention or forcing reclamation.

### Ownership and remaining uncertainty
- RunnerSessions removes closed tabs from its map, selection bindings, navigation and RecentRunnerWork. RunnerPool owns cleaning and retry, then removes settled members and awaits disposal. Standby promotion transfers an existing session, replenishment supplies a new member. The later per-round additions completed faster than initial cold allocation. RunnerSession releases its input, geometry, parsed and output bindings, stops control, and disposes the terminal unless RunnerReplacement transfers it after drain. A restart is therefore not a terminal or page reset.
- RunnerPages seals PageCells on rotation. PageContent owns receipts and image drops. The historical viewer caches at most two selected views and trims inactive views. Deletion removes the view and placement callbacks. The mounted viewport disconnects observers and drag binding on detach. Session disposal cancels page frames, subscriptions, captures and connection. Weak observations distinguish still-reachable samples from known roots. A positive count alone cannot establish a retainer.
- With the ten-page policy unchanged, four long-lived tabs plus four singles reached 44 records including 36 historical pages. During batch 12, five active pages stayed protected while the oldest eligible pages rotated out. Work descriptors and publication identities are separate from rendered pages. At 74 jobs the reused tabs kept 15/14/14/14 attempts and opening keys. Replay protection and work lookup still require these. RunnerContent limits pending fragments and identity keys, and stream bindings are bounded. No change to these policies.
- RunnerImages keeps inventory metadata for the session. Eviction of a placement can leave metadata available through the gallery. The global preview set bounds URLs to eight and 64 MiB, with at most two concurrent reads. The test reached the entry bound, not the byte bound. Inventory sizes alone overstate decoded memory. Page removal calls the existing release/revoke paths. Outstanding reads and waiting callbacks settle through the control owner. Metadata counts are not evidence of retained pixel buffers.
- The Hub log intentionally retains records by age (default 30 days). HubLog serializes operations and replaces its in-memory history with native results. Loading and decoding repeated histories can create temporary allocations. The old deduplication strings were a separate, demonstrable unnecessary root. There is no measured basis to attribute the large commit symptom to those strings.

- By job 79, both runs had zero sampled retired sessions, terminals, buffers, pages, captures, viewer, inventory owners and placements still dereferenceable. At job 83 one old empty PageContent was still observable in each, with no receipts, guards, checking entries or confirmed blocks. Bounded traversal from session and sidebar objects found no path (20,318 and 19,550 objects examined). This cannot see all closures or native roots. Its lifetime is unresolved, with no accumulation demonstrated. Peak samples 256.4 and 268.1 MiB. No settled leak rate established.

### Final Windows interaction
- The first probe assumed two figures and failed on the inline span. Retried against both output-image wrappers. Two 1280-wide decodes, table and code remained present. After 900→750 px shrink and 40→500 px growth with layout in between, all three search states ended within 0.41 CSS px of latest. Searching for Row 501 moved to 9649.6 and held there through 428 px growth and Escape. PageUp produced 357.2 px gap, Home reached zero offset and End restored latest.

- Physical checks used only the final probe window, PID 24388, HWND 88544184, 120 DPI. The predecessor's opaque target ID was rejected without input. Rediscovery verified the same owned window. Wheel moved the mixed viewport from 9649.6 to 9292 CSS px. Dragging from Row 475 beyond the 357.9 px viewport moved it to 14657.6 and selected 19,372 characters across a range 8366 px high. Typing /help left a 2720.4 px gap. Enter cleared the draft, advanced from 796 to 831 terminal lines and restored a 0.20 px gap in both samples 660 ms apart. The image remained decoded. Physical copy and dragging an existing selection to another target were not repeated, so clipboard and drag parity rely on earlier evidence and focused Chromium checks.
- Desktop release and status confirmed input, presentation, lease and worker cleanup. Both native workload cases exited successfully through fixture teardown. The temporary helpers were removed. This is independent focused validation, with no Runner completion gates executed.

## 5. User Verification Message
- Passive search now follows mixed output during resizing. Search movement and deliberate reading stay put until returning to latest or submitting. The final isolated Windows Hub passed wheel, selection and submission checks.
- Two 83-job runs each reached eight simultaneous tabs. Sampled renderer private commit peaked at 256.4 MiB before and 268.1 MiB after the log lifetime correction. At equal occupancy after idle it was 170.6 and 174.8 MiB. The unnecessary log keys were corrected. Neither the original 1.60 GiB symptom nor a process-level memory improvement was demonstrated. The nine-hour cause remains open.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"770","task_workload_id":"a3c3c5d9f7ef437b868bf73303c881c4"}
<!-- TASK_END_RUNTIME_METADATA_END -->
