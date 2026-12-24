# Session Report

## 1. Task Info
- Task Number: 856
- Task Title: Reduce Runner tab switching presentation work
- Task Title (KR): Runner 탭 전환의 화면 처리 비용 절감
- Summary: Measure repeated Runner tab switches after WG2 and reduce viewport lifecycle costs while preserving foreground routing and background processing.
- Summary (KR): WG2 이후 Runner 탭 전환을 측정하고, 입력 대상과 백그라운드 처리를 유지하면서 로그 화면의 반복 처리 비용을 줄인다.

## 2. Work Plan
- Trace Workspace, xterm and mixed log activation using the previous reports and the current source.
- Compare populated ordinary, mixed and retained logs in the managed Chromium fixture. Use measured DOM and lifecycle work to decide whether bounded view reuse pays off.
- Validate active-session identity, input, scroll, log interactions and resource release with focused checks, then record the observed results and remaining limits.

## 3. Work Summary

- The selected-ID key in Hub remounted Workspace and its log subtree. The live xterm and selected history reader already survived the switch, but the new viewport reattached them, recreated its observers and rebuilt mixed DOM. WG2 already removed repeat Markdown lexing for eligible messages. The matched post-WG2 baseline still rebuilt the mixed heading on every return and took materially longer to expose the populated mixed log than the ordinary one.
- Workspace now keeps its output shell through Runner selection. The selected session continues to own status, composer, images, bookmark and input in the same commit. The terminal surface can keep the immediately previous Runner's eligible live text-only mixed DOM. It keys views by session instance so that a replacement using the same tab ID invalidates the old view. Frozen text has no interactive chrome, page subscription, active search, drag binding or host geometry observer. Background PTY parsing and acknowledgements continue.
- Activation projects the current page and terminal palette, refreshes translated controls when the language changed, and restores the reading position or follows the current bottom. Eviction, closure and replacement release the hidden DOM. Image-bearing and interactive rich blocks use the existing mount and lease lifecycle. Historical xterm readers and cold Markdown keep their existing session-owned caches.
- Geometry cancels pending fits when the foreground host detaches and stops scheduling new fits while it is absent. Existing in-flight resize settlement remains session-owned. The terminal sets its background on first open or theme change. Mixed scroll restoration skips an equal write. DOM mutation observation runs only for active mixed searches, and the ordinary search addon releases its parser-listening refresh work when the terminal leaves the foreground.
- Keeping all Workspaces, keeping xterms attached off-tab, and retaining image or interactive output would broaden DOM residency or lifecycle ownership. The selected solution keeps one optional text tree. Cold, evicted, historical and image-bearing views can still incur reconstruction. React commit, xterm attachment, layout, and scroll restoration remain part of foreground activation. Session publication and serialization remain WG4 work.
- AgentRunnerHub owns all affected Hub surfaces, including sidebar selection, output, search and bookmark controls, and the composer. The registered design domain inventory was empty. The Workspace project index had no matching information-retrieval or Runner request-path policy.

## 4. Validation Evidence

- The managed Playwright fixture used the same 1280 × 800 headless Chromium viewport, real Hub and xterm code, and fake native transport for both revisions. It alternated between a live mixed Markdown log and an ordinary log, each with 1,200 appended styled rows. The second phase retained the ordinary log after a synthetic nonzero exit. Each phase sampled three returns to the mixed target. The ordinary column excludes the click on the already-selected tab at the start of the exit phase.

| Target and phase | Click to selected row, median ms | Click to correct visible DOM, median ms | Click to next observed animation-frame callback, median ms |
| --- | ---: | ---: | ---: |
| Mixed, both live | 74.8 → 30.0 | 74.9 → 30.3 | 78.5 → 33.6 |
| Ordinary, both live | 19.8 → 16.0 | 19.8 → 16.0 | 20.7 → 17.3 |
| Mixed, ordinary peer exited | 78.2 → 28.9 | 78.3 → 29.0 | 81.4 → 31.0 |
| Ordinary, retained after exit | 21.1 → 17.9 | 21.2 → 18.1 | 22.1 → 18.9 |

- The baseline reused the same mixed heading node on zero of six returns. The final build reused it on all six. Selection used the target row's `aria-current`. Content used the target tail in the visible ordinary or mixed DOM. The observer usually saw selection and content in the same commit. These small samples measure DOM availability and the next observed callback. They include React, attachment, visibility checks, layout and scroll work together. They cannot apportion those costs or establish native WebView latency or physical paint.
- The regression verified one hidden mixed tree and one attached terminal host after repeated switches. The parked session had zero page listeners, no pending page frame, no mixed search observer and no geometry fit timer. A background write was acknowledged while the parked DOM stayed frozen. Returning showed the new output, preserved the reading position and draft, restored search without stealing focus, and followed later background output after jumping to the bottom. Third-tab eviction, inactive tab closure and inactive process replacement released the hidden tree.
- TypeScript passed with `npm exec -- tsc --noEmit`. Focused Chromium runs covered search and clipboard, drag, bookmark, terminal geometry, completed log retention, history navigation and disposal, queued work and rapid selections, image ownership, WG2 parser reuse, keyboard focus and originating-session composer input. The 13-case batch passed in `69d727af-4c9b-4404-a96c-044952027f17`. The final switch and inactive replacement cases passed in `23e10255-84ee-4029-9fb3-05f65fd7d6fc`. The final five-case search, follow and late-history batch passed in `38eb609b-3622-4c9a-9b84-6346d2d6d3b9`.
- Baseline run `d01aed02-46c6-4dd9-83c3-49911de8d36b` used the original presentation. The first probe, `35a670e3-18a4-4f67-80eb-6e3dee74f540`, timed out because it expected the wrong `aria-current` value. The corrected sampler produced the comparison. The retained exit was simulated. Native WebView interaction, authenticated interrupted-work recovery timing, long-running renderer memory, physical paint and the intermittent Activity acceleration remain unverified. The settled switch samples cannot establish whether Activity acceleration improves.

## 5. User Verification Message

- Repeated mixed-log returns used the existing text DOM and became substantially faster in the managed Chromium fixture. Selecting a Runner exposed its own log and composer together. The retained text log stayed inactive, caught up on return, and was released on eviction, closure or replacement. Production WebView timing and the reported temporary Activity acceleration remain open.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"856","task_workload_id":"6b6421c63a674032a07128ea356f864f"}
<!-- TASK_END_RUNTIME_METADATA_END -->
