# Session Report

## 1. Task Info
- Task Number: 782
- Task Title: Verify Windows history restoration and diagnose Account selection
- Task Title (KR): Windows 기록 복원 검증 및 계정 선택 실패 원인 분석
- Summary: Compare displayed Hub builds across cold restarts, live interactions and historical reader lifetimes.
- Summary (KR): Hub 변경 전후의 재시작, 실시간 상호작용과 기록 뷰어의 자원 사용을 Windows에서 비교한다.

## 2. Work Plan
- Trace Task 780 and earlier renderer measurements. Replay the staged native case across the parent and current revisions and trace the first divergence through selection, readiness and submission.
- Measure cold admission, first and repeated display, idle and release with isolated normal, dense and multiple-tab fixtures. Separate renderer samples from other process costs.
- Repair only demonstrated in-scope causes, repeat affected checks and record evidence limits.

## 3. Work Summary
- Replayed 5373a9ff and parent 12a461a0 against the same isolated producer. The reported disabled, empty Account control did not recur. The first verified observation defect was that the test could declare the change from the button text while session_config.apply was still queued. Both versions did this. This does not establish the cause of the old timeout.
- Strengthened tests/native/webdriver/page-history.mjs. Bind the restored tab and generation, check fresh settings, provider, current and alternate fixtures and model readiness, then use the existing immediate Apply assertion exported from terminal-presentation.mjs. Require a successful committed change and unchanged effective model, effort and tier. Kept the button, displayed output, page, attempts and immutable text checks. Recheck emphasis, table headers and inline code on every return.
- Left application code, account safeguards, live rendering, history acquisition, caching, images and Runner unchanged. No established application defect. Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No project leaf applied to test-only observation changes. No specification impact. The docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md routes to runner_terminals.md and native_automation.md, RunnerPages.ts, runnerPageHistory.ts and the existing test entry remain accurate.

## 4. Validation Evidence
### Account and cold restart

- Task 780 recorded timeouts in 62f680cc and f123a7d6. Its second run saw an empty disabled field after choosing the alternate. There was no correlated failure receipt or producer exception in that record. The first failure point we can establish there is the expected UI observation. A lost connection, bad fixture or timing cause cannot be assigned from that alone.
- Current unmodified npm run test:native:probe -- --case runner-page-history --producer-source D:/Codex/agent-workspace passed ace9cce8 (24508 to 39156). The staged producer used Workspace adb69fc10, disposable profile skeletons, scripted account availability and model catalog. No active user session or provider work. The earlier producer SHA was not recorded.
- Parent f4463223 (24596 to 35192) passed the account sequence with the same staged producer, five modes, resize, switch, /status, /help and Account order. Adapted the comparison for plain xterm by excluding Markdown-only checks and mixed-reader search and selection. Before editing, Codex was ready, both profiles were present, the Account trigger was enabled, current profile bailesx and model catalog available. Selection returned from index 1 to 0. While Apply was queued the selection and button already read bailesx2 and the new catalog was missing. Output appeared and history reopened intact. This baseline did not separately assert a completed receipt.
- Restored trace 40714708 passed. Same before, submission and queued states. After displayed output, Apply was completed, accepted and applied with an account success step and matching observed profile. The immediate catalog transition was also present on the parent. RunnerQuickSettings calls follow before quick.change. RunnerQuickConfig plans and applies through session configuration. The history reader never issues that request. After each command and the account click the live viewport owned input, the hidden reader had no focus, selection anchor or hit at the sampled point, and selection length was zero. No evidence of input interception.
- Strengthened case 8c4bd78e passed (38848 to 420). New process and Runner sessions, same tabs and completed selectors, authenticated work.history and usable page 1 with background progress. Direct, Pure Direct, Subagent and Task each showed two bold spans, three headers and sample.txt code, ordinary card and completion output. Task revision and Issue Reporter checks passed. Search, select-all, account and commands, page 1 output, zero work attempts and intact page 2 passed. The harness runs restart interactions before showing the replacement, then observes the final displayed page. Input was WebDriver DOM input, not physical keyboard or foreground mouse input.
- Focused npm run test:e2e selection in tests/e2e/{page-history,work-pages}.spec.mjs passed 16/16 (8177db78). This includes isolated headless Chromium clipboard copy through the test bridge, live completed Markdown, Agent image and preview checks, cursor, selection, eviction and disposal. No desktop clipboard access or native generated-image claim. Native probe builds also ran TypeScript/Vite, Tauri debug and ordinary Cargo check. git diff --check and UTF-8/LF, no BOM and untouched byte checks passed.

### Matched displayed Windows samples

- Temporary nativeSuite cases used the ordinary probe build owner. Old is the 12a461a0 application from a Git archive, new is 5373a9ff production source. Same locked packages, staged producer, synthetic completed selectors and isolated app data per run. Three tabs in order Pure Direct, Task, Direct. Relaunch through normal exit, restore the same workspace without retained PTY, show nonactivating at 1000 × 702 WebView pixels, explicitly select Direct. Normal and dense Direct history contained 1,119 and 22,325 UTF-16 units including control styling, one and 24 copies of the completed answer pattern. Each case checked the three admitted tabs before opening any page. New readers displayed two and 48 strong elements respectively.
- Times in ms. Live is from replacement WebView navigation time origin to first observed visible page 1, ready control and available Quick Settings. Includes startup of the staged Runner sessions and WebDriver sampling latency. Excludes process creation before WebView navigation. History is work.history call through admitted page notification including transport and assembly. First and repeat use mounted pages.select and readiness plus visibility and animation frames, not hardware scanout. Repeat shows median history/live for eight round trips. CPU is cumulative renderer CPU delta rounded to ms over first, return plus eight pairs, 12 progress writes through displayed step 11 and idle. Intervals include automation and sampling overhead. Idle spanned 3.7–4.1 seconds.
- Following Tasks 766/770/777, scoped CIM to the owned Hub PID and sole WebView2 browser child, then its sole --type=renderer. Rechecked browser and renderer PID and renderer creation FILETIME every sample. Only Get-Process renderer CPU and PrivateMemorySize64, shared across the UI. No Hub-native, browser, GPU or unrelated CPU or memory. Private MiB sequence is before history display / open / repeated / idle / three visited tabs holding views / inactive trim / reopened then deleted / about six seconds after closing all tabs.

| Build and case | Hub/browser/renderer | Live | History | First | Repeat | CPU | Private MiB |
|---|---|---:|---:|---:|---|---|---|
| old normal2 | 248/31028/26208 | 8464 | 59.4 | 15.8 | 9.7/9.3 | 141/94/63/0 | 82.0 / 83.8 / 92.5 / 95.1 / 101.3 / 102.2 / 104.0 / 112.1 |
| old dense2 | 8688/17028/28192 | 7371 | 193.4 | 30.0 | 10.0/10.0 | 94/156/78/16 | 88.6 / 91.4 / 96.3 / 98.4 / 101.4 / 101.3 / 102.4 / 108.5 |
| old normal3 | 31632/25416/12308 | 8323 | 71.0 | 17.6 | 10.5/10.0 | 47/78/141/0 | 78.6 / 82.8 / 87.8 / 90.1 / 95.9 / 95.8 / 97.4 / 110.8 |
| old dense3 | 11716/38544/34048 | 8369 | 223.9 | 27.2 | 10.4/10.6 | 47/125/47/0 | 92.4 / 93.7 / 101.4 / 105.0 / 114.1 / 117.4 / 117.0 / 118.2 |
| new normal2 | 16568/15340/27764 | 7819 | 80.8 | 24.9 | 10.0/10.3 | 31/125/141/0 | 87.6 / 86.1 / 87.3 / 90.9 / 94.3 / 94.3 / 94.5 / 97.8 |
| new dense2 | 28932/31260/23276 | 7866 | 252.6 | 30.8 | 11.0/10.6 | 94/109/16/0 | 91.2 / 89.6 / 93.5 / 93.0 / 94.1 / 93.9 / 94.0 / 102.0 |
| new normal3 | 33456/39100/28792 | 6306 | 59.9 | 21.1 | 10.5/10.5 | 63/156/31/0 | 89.9 / 92.5 / 89.3 / 92.2 / 94.8 / 94.6 / 96.3 / 98.7 |
| new dense3 | 15604/10292/8164 | 6417 | 223.9 | 29.5 | 10.7/10.6 | 31/78/172/0 | 92.8 / 96.8 / 99.6 / 90.0 / 92.6 / 92.4 / 92.5 / 103.1 |

- 58c9b99d passed all four parent samples (Node reported 5 passes including environment, zero failures, PowerShell output wrapper returned 1 after native stderr). 8c4bd78e passed four restored cases plus Account and environment, exit 0. Warm machine caches and host load were uncontrolled. Grouped runs and short CPU samples limit precision. No consistent startup slowdown. Dense acquisition ran 224–253 vs 193–224 ms. Normal Markdown first display added about 4–9 ms. Normal navigation CPU ran higher in this pair, but the earlier restored normal run measured 63 ms for that interval, and dense navigation did not show this increase. Repeat visits remained near 10–11 ms. No confirmed material regression in these samples.
- RunnerPages.restoreHistory admits text and ranges. RunnerHistoryViewer.show calls historyOutput on a miss. No views at admission, one stable view through repeated visits, no hidden subtree mutations and only initial ResizeObserver delivery through progress and idle. RunnerLogViewport memoizes the inactive reader. MixedOutput detaches search, drag and layout observers while inactive. Chromium lexer count stayed zero before selection and two through reuse, then four after eviction and reopen. Native observations do not count every layout or lexer call.
- Cache capacity in source is two connected or one detached, with trim on detach and resize. Three selected readers remained across three tabs. Mounted trimHistory cleared the inactive spare, delete cleared its replacement, and tab menu disposal left zero rows. Weak references showed disposed or collected objects at release. Private memory stayed above baseline after tab closure on both builds. No forced collection, immediate allocator return or long-session leak claim.

### Larger display and evidence limits

- Initial comparison harness failures were separate from Account. Parent normal1 expected a mounted Runner before selecting one and timed out. The replacement actually starts with no active Runner. Selected Direct explicitly after show. Parent dense1 missed the 30 s selector deadline for 100 messages, restored dense1 with ten longer batches missed the 90 s admission deadline, and restored single-tab dense4 (d1b4a13c) missed the 120 s selector deadline with 100 messages. No fixture exception in the selector diagnostics. Those attempts do not establish a renderer failure or an equivalent large cold-load measurement. Used 24 messages for matched native acquisition and a separate display probe for the larger size.
- Display-only stress comparison with one tab (67c5e239 parent, c931a43e restored, two passes each). Repeated the admitted 22,325-unit history four times in memory with corresponding range offsets before opening. This measures 89,300 units and 96 answers, close in length to Task 780 but different in message count. No journal or transport changes. Same sample definitions as above, with one reopened tab instead of three. Restored showed 192 bold spans and retained 96 articles while hidden with no mutations through updates or idle. Eviction took the document from 3,520 to 141 elements. Both views were gone after closing in each restored sample.

| Build | Hub/browser/renderer | First ms | Repeat ms | CPU ms | Private MiB |
|---|---|---:|---:|---|---|
| Parent | 28584/38096/32248 | 65.0 | 9.1/9.5 | 172/141/94/0 | 64.2 / 70.9 / 88.1 / 89.8 / 90.6 / 91.4 / 102.6 / 106.0 |
| Parent | 17184/36832/26744 | 45.7 | 9.9/9.9 | 125/125/47/0 | 61.4 / 69.3 / 87.1 / 90.1 / 89.7 / 90.6 / 89.5 / 89.8 |
| Restored | 34916/17748/9852 | 49.6 | 9.5/10.0 | 94/141/156/0 | 61.9 / 73.2 / 89.4 / 87.4 / 90.0 / 93.8 / 85.4 / 85.8 |
| Restored | 39172/32216/37672 | 53.7 | 10.1/9.8 | 203/156/47/0 | 64.3 / 76.3 / 87.9 / 90.3 / 92.6 / 96.4 / 88.8 / 89.3 |

- Large first-open private memory increased about 11–12 MiB versus 7–8 MiB for plain history. Repeat memory overlapped. Short samples support retaining demand-driven reuse. All owned Hub runs settled. Execution policy rejected recursive scratch cleanup. Removed the named temporary scripts and archives separately. The ignored parent fixture under temp/782/old remains with its local test evidence. Native probe evidence follows the local seven-day retention guidance.

## 5. User Verification Message
- The strengthened isolated restart case and focused browser checks passed. No user session or account changes were needed. The original timeout could not be reproduced, so its cause remains open. The 89,300-unit comparison covers display only. Full cold acquisition at that size remains unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"782","task_workload_id":"4ff8fc9ce5eb41a586bfdf38767396fd"}
<!-- TASK_END_RUNTIME_METADATA_END -->
