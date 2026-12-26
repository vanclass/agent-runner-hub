# Session Report

## 1. Task Info
- Task Number: 862
- Task Title: WG9 compact execution Activity tree for AgentRunnerHub
- Task Title (KR): WG9 AgentRunnerHub 실행 활동 트리 구현
- Summary: Present WG8 execution state, hierarchy and durations in the selected Runner workspace above Quick Settings.
- Summary (KR): 선택한 Runner의 빠른 설정 위에 WG8 실행 상태와 활동 계층, 경과 시간을 표시한다.

## 2. Work Plan
- Bind a focused React panel to the existing Activity store. Project exact relationships and preserve per-session disclosures while isolating elapsed updates from the terminal.
- Integrate a bounded scrolling hierarchy with the workspace insets and shared gap. Keep navigation, the composer, footer, transport and terminal output intact.
- Exercise the real workspace with controlled records in Chromium. Measure spacing and geometry, verify localized waits, timers and tab changes, and retain screenshots and WG10 limits.

## 3. Work Summary
- Workspace mounts ExecutionActivity between the log context and Runner Quick Settings. It passes only the existing pages.activity read surface. RunnerPages, ActivitySync and the presentation stream retain data, timing, synchronization and acknowledgements. Terminal bytes, input, geometry, the HubActivity footer and Runner control remain with their existing owners.
- The panel projects each committed snapshot with activityOrder. Exact parent links form branches. Independent roots remain peers, unresolved links are marked, and only active descendants contribute to branch counts. An unavailable or empty snapshot removes the panel. Partial snapshots are labeled. The English and Korean rows keep status and elapsed time separate from role and detail text.
- A weak per-store disclosure map retains stream and branch choices across tab switches. Stream replacement, missing records and session release invalidate obsolete choices. This avoids copying Activity into general snapshots, saves or a parallel subscription. No editing, submission or history interception was needed.
- Duration labels sample elapsedSeconds directly. The one-second clock serves visible running labels and stops when the last subscriber leaves or the document hides. Updates use ordered, synchronous projection for one bounded map on the UI thread. Worker dispatch or per-row intervals would add synchronization without independent heavy work. No CPU improvement was inferred.
- Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md. No Runner retrieval or request path changed. Updated the Structured Activity specification and index to connect the presentation and workspace tests to their existing owner.

## 4. Validation Evidence
- npm ci and npm run build passed. Vite reported its large-chunk warning. The source diff, LF boundaries, UTF-8 Korean comments, matching 24-key locale groups and specification links were checked separately.
- Focused npm run test:e2e in Chromium passed 15 distinct cases. Five execution-activity cases exercised the actual Hub workspace with simulated ActivityStore publications. Five structured-activity cases exercised WG8 synchronization separately. The shared workspace layout also warranted the crowded Quick Settings case, three WG6 mixed-output cases and the retained-scrollback search/copy case. Line selectors missed the regression cases, so separate title filters selected them.
- Verified single execution, parallel groups, nested and repeated specialists, unresolved links, partial coverage, stream replacement, keyboard focus, per-tab disclosures and a frozen 01:22 Issue wait with independent work. Visible running labels shared one interval. The added interval disappeared for inactive, collapsed and scroll-clipped work. Returning elapsed matched the current receipt basis. The sampled tick left xterm row markup, RunnerSessions publication and save counts unchanged.
- Initial selection setup picked an empty cell. Selecting a known line exposed the fixture's missing Windows geometry support. Simulated prepare, retirement marker, apply, readback and finish responses then exercised the existing geometry owner. Row count changed while scrollback position, selected text and page index survived expansion and removal. Draft text persisted. No installed Runner or native CPU observation was made.
- At 1280×800 the Activity border, first Quick Settings button and composer started at x=248. Both visible gaps measured 6px using the workspace gap and removing the quick scroller's extra block padding while Activity is present. The collapsed panel measured 40px, rows 36px and expanded panel 181.05px of 603.5px with a 338.45px terminal host. At 626×450 both gaps remained 6px, the scrolling panel used its 80px floor and the host retained 134.66px. No horizontal overflow was observed. Removal restored initial geometry.
- Reviewed [collapsed](../docs/implementation_specs/execution-activity/collapsed.png), [expanded](../docs/implementation_specs/execution-activity/expanded.png), [waiting](../docs/implementation_specs/execution-activity/waiting.png) and [Korean dark theme](../docs/implementation_specs/execution-activity/waiting-ko.png) captures. Differentiated the expanded heading from the root and aligned static chevrons. The supplied A tree and C density targets are met by measurement and inspection. AgentRunnerHub at Product root dot, revision f8e09441f2a51c2aff5651c86b9476074558def5, returned no design domains and an unregistered web-app-ui index. No concept or preview.html was available in the checkout for direct comparison. Reference-specific deviations remain unverified.

## 5. User Verification Message
- Inspect the linked captures for the tree, state labels and spacing. The terminal still shows its original Activity. WG10 should verify installed Runner behavior and the explicit visual-readiness boundary before suppression, then compare native CPU use. WG8 data acknowledgements alone do not establish that the panel was presented.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"862","task_workload_id":"ebeb0c4ebc6f4dcfaf9ea8418b6b11af"}
<!-- TASK_END_RUNTIME_METADATA_END -->
