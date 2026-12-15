# Session Report

## 1. Task Info
- Task Number: 761
- Task Title: Reduce repeated processing in Hub Runner log views
- Task Title (KR): Hub 러너 로그 화면의 반복 처리 절감
- Summary: Measure update costs and renderer memory separately, reuse confirmed output and preserve interactive history.
- Summary (KR): 갱신 비용과 렌더러 메모리를 따로 측정하고 확정된 출력을 재사용하며 기록 탐색과 상호작용을 유지한다.

## 2. Work Plan
- Trace capture, content placement, viewport and disposal. Establish repeatable browser and isolated Windows baselines before production edits.
- Separate immutable ranges from the mutable screen and reuse projection and rendered subtrees. Coalesce display work independently of ordered parsing and review resource release.
- Repeat the workloads and focused interaction tests. Report CPU, private commit and remaining verification gaps independently.

## 3. Work Summary
- Changed PageCells to store the retained transcript in LiveLines. Absolute chunk boundaries keep row identities across appends. A live snapshot shares complete groups and copies the mutable edge. Rotation alone materializes a flat history snapshot. The physical eviction ring and xterm remain authoritative for retention and live cells. No virtualization, second transcript or persistence changes.
- PageContent tracks guarded receipts separately, caches confirmed absolute placements and rechecks mutable bodies. Fallback references cover only replaced strings. MixedOutput renders keyed groups and chunks with the existing renderers. Full list diffing would still touch all history. Changing React context per update also propagated across the tree in profiling, so the final path uses stable props.
- RunnerPages coalesces live display signals to one pending frame per presentation, with cancellation on publication, detach, replacement and disposal. Ordered parsing, guard checks, binding, navigation and completion stay synchronous with their existing owners. Search refresh now follows DOM text/child mutations. Resize observation follows the bottom while preserving manual scroll.
- Replaced Hub-wide descendant-dependent drag cursor selectors with drag state on the Hub element. The location of these rules outside the log view mattered because they invalidated styles across the retained log even without a drag. No changes to drag admission, targets or operation semantics.
- Disposal clears capture, records, pending references and listeners. Restore releases displaced captures. Disconnect trims inactive history views and refreshes stale mixed associations. Image placement cleanup detaches unresolved release closures from stopped inventories and removes released weak associations. Verified previews retain the existing bounded resource policy. No new public test seam or compatibility wrapper.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No Runner request or information retrieval path changed. No specification impact. The Work pages section in docs/implementation_specs/runner_terminals.md and its IMPLEMENTATION_SPEC_INDEX.md routes still describe the same capture, attribution and normal-flow renderer contracts in runnerPageCells.ts, pageContent.ts, MixedOutput.tsx and tests/e2e/work-pages.spec.mjs. The new range storage and cursor hook are internal.

## 4. Validation Evidence
- Installed locked dependencies with npm ci. For before/after, used the local Playwright fixture, one mounted Runner, the same image, GFM/code, rich table, cards, charts, diagrams, SVG, design and seven-run ANSI rows. Each series had ten turns of one changing last line, one identical write, one row append or five concurrent queued writes per burst. Each turn waited for write callbacks, two animation frames and a scrollHeight read. Results include layout, browser scheduling and harness time, not isolated React durations. Host contention varied, including concurrent native compilation.
- Chromium elapsed ms per ten turns, baseline → final. Capture plus projection is total ms inside pages.mixed for progress only.

| Logical lines | Progress | Identical | Append | Burst | Capture + projection |
| --- | --- | --- | --- | --- | --- |
| 500 | 673 → 141 | 653 → 143 | 1244 → 217 | 755 → 139 | 5.8 → 5.7 |
| 4,000 | 4200 → 235 | 3881 → 141 | 8123 → 365 | 4340 → 254 | 4.9 → 3.3 |
| 10,000 | 9977 → 427 | 10331 → 210 | 19724 → 564 | 11397 → 412 | 5.5 → 3.7 |

- Development-mode projection calls per series were 20/20/40/20 before and 20/20/38/22 after. Bursts already batched in this fixture. No general reduction of React render frequency inferred. For the measured simple tail, only the final partly filled chunk and mutable screen chunks require new line elements instead of 491/3991/9991 terminal rows. Rerender cost still includes layout, xterm, DOM size and actual text/search changes. Content changes that alter the placement index or theme can trigger wider work.
- Normalized initial innerHTML SHA-256 matched at every size after excluding Blob URLs. Span counts 3363/27863/69863 and final scroll heights 11968/80218/197218 px matched. At 10k lines the coarse JS heap samples across batches ranged about 171–213 MB before and 144–165 MB after. Samples include temporary allocations and different collection points. They measure neither retained size nor process commit.
- With chunk reuse but old selectors the 4k progress series still took 2887 ms. A separate Chromium profile across four series recorded 14.60 s style recalculation, 0.32 s layout and 0.31 s script time. Removing the Hub drag selectors in a diagnostic reduced a sampled 500-line layout read from 56 ms to 1.6 ms. Two follow-up profiling attempts under load hit suite/evaluation timeouts. Final ordinary tests used the shipped rules without diagnostic overrides.

- A focused Chromium run covering work pages, page history, PTY and log viewports and navigation drags passed 109/112. Follow checks failed by 244 and 40 px when image geometry changed before a queued scroll event. The third failure read count after disposing restored history. Fixed the event race by tracking the last automatic bottom. The restore test now checks the recovered inventory before disposal. A separate test checks that disposed owners actually release their data.
- All seven targeted cases then passed three times each. A subsequent mixed subset passed 36/37. The new cross-viewport mouse drag case initially lacked the image required by its setup. With a valid fixture it passed three times. The new physical eviction test initially omitted ANSI resets and the leading blank retained at a hard separator. Correcting the expectation to the original capture algorithm passed. Search, keyboard and clipboard, chart choices, theme, verified images and retries, delayed bindings, identical guard rewrites, reflow, background parsing, navigation, replacement and disposal have Chromium coverage. No separate continuous pixel recording or native clipboard/drag comparison was made.
- In three independent Chromium contexts the mixed history → deletion → tab close sequence reduced attached document element counts from 312 → 169 → 92 every time. Approximate heap MB at those stages was 34.6/38.1/38.0, 33.5/37.0/35.3 and 33.3/36.8/35.0. Checked no remaining capture, reader terminal, frame, connection, records or page listeners on each closed owner. These are lifecycle observations, not proof of process memory recovery. Timing and memory samples used no forced collection. The existing standalone WeakRef history test invokes its own collection check, excluded from performance evidence.
- A later submission check exposed a 42685 px gap when the reader was away and no output had arrived yet. An explicit follow transition now synchronizes the mixed viewport without waiting for geometry. The new submission assertion passed. Earlier timings and native probes exercised the same ordinary update path before this final submission-specific adjustment.

- Final TypeScript no-emit check and 12 affected Chromium cases passed, including submission without new output, delayed images, repeated reflow, cache eviction, selection, history, background parsing and closure. The full earlier 112-case selection was not repeated. New checks are in tests/e2e/work-pages.spec.mjs. Verified local diffs, LF, strict UTF-8, absence of BOM and unchanged Korean comments. Temporary measurement edits were removed.

### Windows Hub WebView2

- Used test:native:probe mixed-resize on Windows with a disposable application/profile and the project’s staged producer from the same local Workspace revision a2b5cd1bf. One assigned Runner produced verified Markdown and six generated/inline previews. A temporary fixture added 3970 styled rows and a 50 ms progress timer via the mounted presentation write path. No production instrumentation or external PTY rate change. During sustained updates the page had 3991 terminal rows, 27812 spans and 59853 descendant nodes, near the reported 4021 / 26876 / 57778. The native test used the real Hub and renderer with a synthetic workload, not the user’s session.
- Measured the single renderer identified under the owned Hub’s WebView2 process via Get-Process CPU seconds and PrivateMemorySize64. CPU percentages are delta CPU divided by elapsed wall time and 16 logical processors. Samples bracket three nominal 5 s intervals plus WebDriver and sampling overhead, then a settling pause and nominal 8 s idle. They are approximate, including timer delays, host contention and process lookup jitter. Measurements preceded the displayed resize checks and ran with the fixture window hidden.

| Native run | Busy CPU s / wall s | Machine CPU | Updates at last busy sample | Private MiB load / max busy / last idle | Idle CPU s / wall s |
| --- | --- | --- | --- | --- | --- |
| Original | 18.83 / 18.21 | 6.46% | 104 | 285 / 575 / 212 | 0.156 / 8.81 |
| Optimized | 8.45 / 19.96 | 2.65% | 392 | 204 / 222 / 171 | 0.016 / 9.37 |
| Optimized with original cursor CSS reintroduced | 28.52 / 27.81 | 6.41% | 86 | 213 / 620 / 213 | 0.797 / 11.43 |

- Native CPU improved materially in the reproduction. A separate optimized run measured 2.58% and 211 MiB max busy. Reintroducing only the prior broad selectors in a fresh control restored approximately one core of load despite retained chunks. This, together with the browser profile, points to style invalidation as the dominant cost here. History processing cost is real, but the timings do not independently establish a specific CPU or commit reduction from copying alone.
- Native memory improved for the busy sample. The control reached 626 MiB just after stopping updates before falling back to 213 MiB. The large transient change with similar retained DOM and JS heap does not establish a leak or identify the allocator. The reported 1.60 GiB was not reproduced. Long-duration private commit and exact real-session CPU remain open. Resident full history, xterm and verified previews remain intentional.
- An initial displayed probe failed its foreground-activation check. Sampling was moved before display. The baseline and optimized mixed-resize cases then passed including resize, maximize, restore and retained image checks. One later attempt to dynamically inject old CSS after sampling timed out in WebDriver. A fresh control instead loaded those rules before populating the log and completed active and idle measurements, then failed its initial displayed viewport settling check. The same invocation’s optimized case passed. Owned teardown confirmed stopped in both. No pass claimed for control presentation. No interaction with the running user Hub or real history.
- Native cases used a staged frontend from before the final submission-only follow correction. That transition was reproduced and rechecked in Chromium. Native manual submission, physical drag/clipboard, sustained real-workload growth, frame-by-frame flicker and repeated native close/delete memory trends remain unverified. The available isolated mixed-resize fixture covers a single instrumented work page per process and does not supply the original hours-long workload. Browser lifecycle observations cannot close those gaps.

## 5. User Verification Message
- The isolated Windows workload showed lower renderer CPU and transient private commit while retaining the complete page. The 1.60 GiB report remains open. For follow-up, compare a long representative workload in an isolated Hub with the same renderer process tracked through active output, idle, history deletion and tab closure. Check that submitting while reading older output returns to the bottom before the next line arrives.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"761","task_workload_id":"58ce2bc21c584c15bb9a25f320acd0b4"}
<!-- TASK_END_RUNTIME_METADATA_END -->
