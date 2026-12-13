# Session Report

## 1. Task Info
- Task Number: 684
- Task Title: Reduce concurrent Hub terminal resource costs
- Task Title (KR): 동시 실행 시 Hub 터미널 자원 사용량 절감
- Summary: Measure Windows host and WebView2 costs separately and eliminate verified redundant work while preserving terminal history and recovery.
- Summary (KR): Windows 호스트와 WebView2 비용을 분리 측정하고 터미널 이력과 복구 동작을 유지하면서 확인된 중복 처리를 줄인다.

## 2. Work Plan
- Trace native retention, presentation, checkpoint, preview and disposal paths against current source and prior recovery evidence.
- Measure a fixed concurrent workload in isolated Windows Hub runs. Separate host, WebView2 and workload processes and compare output, switches, preview release and removal.
- Change only measured redundant work in existing owners. Repeat the workload and check visible terminal operations, notification and recovery contracts. Record variability and remaining costs.

## 3. Work Summary
- Changed src/hub/hubAttachment.ts. Each Runner or Single Entry checkpoint now keeps immutable clipboard image strings by reference alongside a small JSON projection. It compares both metadata and exact image contents, including pending and failed selections. Only transmission and explicit reads need full values. Native recovery still gets the original JSON, with the same revision, one in-flight write, latest pending edit, rollback and clear semantics. A restored native value can compact on the first matching update.
- This removes the extra long-lived serialized copy of a staged image in the document and avoids rebuilding it for unchanged control updates. The native copy and Blob remain necessary for recovery and preview. Rejected hash-only equality, tracking mutable selection identity, delaying acknowledgement and skipping inactive parsers. Each could miss a real edit or change a replay or submission boundary. No editor, selection or history operations were intercepted.
- Measured frequent fleet publication. RunnerSessions.sessionChanged checkpoints the tab and publish checks Single Entry and projects all tabs. RunnerWorkspace.save already compares before storage. Hub, HubLogCapture and HubWorkNotifications consume notifications even when the sidebar looks unchanged. Kept these synchronous consumers and their order. The measurement identifies repeated projections but does not establish which control transitions could safely be suppressed.
- Kept Rust stream.rs retention. It charges exact boxed payloads plus metadata against 4 MiB per session and 32 MiB shared. Delivery makes a transient byte copy for one unacknowledged output per subscriber. No measured persistent duplicate native history justified changing that boundary. Acknowledgements, geometry, provenance, gap reporting, exit and detached draining stay unchanged. The 8 MiB native checkpoint budget and revision fences remain in place.
- RunnerTerminalPresentation keeps xterm for search, selection and scroll position. Attachment cleanup disconnects resize observation and detaches DOM. The circular list reserves slots for 10,000 history lines, without constructing that many populated rows up front. No detached render callbacks were observed. Removing a live parser would also affect PTY acknowledgement and replies. Retain the presentation through process replacement and dispose it on final removal.
- Checked local_preview.rs, localPreviews.ts, localImageResources.ts, referenceSelection.ts and runnerImages.ts. Selected images use bounded reads and Blob URLs. Other file viewers load on demand and reuse selection entries. Late results are fenced. Generated previews use bounded reads and eviction. The clipboard preview reused one URL across switches and revoked it on removal. No decoder or cache change was warranted.
- AgentRunnerHub PROJECT_POLICY_INDEX.md checked. No Runner request or information retrieval change. No specification impact. docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md and runner_terminals.md already route attachment recovery to hubAttachment.ts and tests/e2e/runner-attachment.spec.mjs. The projection stays private to the existing owner.

## 4. Validation Evidence
Windows x64, isolated native probe, dev Rust host and built Vite assets. Fresh profiles with the same staged Runner source and controlled catalog. Four real connected Runner tabs plus standby, one selected. Open and dismiss a deterministic 512 × 512 pasted PNG (902,594 bytes), keep it staged, issue 15 rounds of concurrent /help on all four via runner_command, wait for authenticated completions, visit each tab, remove attachment, remove three tabs. No provider work dispatched. Sample after 900 ms per phase. Same temporary process and page counters in both runs, removed afterward. Nonactivating capture followed background measurements.

Native probe 5ce73bcd before and 414db360 after, both passed. Values in MiB, before → after. Process pairs show private bytes / working set summed by group from psutil on the fixture PID and descendants. WebView2 had six processes. Other children include Runner and its supporting processes, excluded from both Hub columns. System commit from GetPerformanceInfo is machine-wide. Working sets may share pages.

| Phase | Rust host | WebView2 | Other children | System commit |
| --- | --- | --- | --- | --- |
| Idle | 12.4/45.7 → 11.6/45.9 | 235.0/386.4 → 348.9/478.8 | 500.1/621.7 → 499.9/622.0 | 43886 → 48530 |
| Preview open | 13.4/46.7 → 12.7/47.0 | 234.7/405.5 → 219.4/408.7 | 500.1/621.7 → 499.9/622.0 | 43947 → 48437 |
| Closed, staged | 13.4/46.7 → 12.7/47.0 | 230.5/402.3 → 228.5/403.8 | 500.1/621.7 → 499.7/621.9 | 43987 → 48211 |
| Output | 15.7/49.0 → 18.1/50.8 | 307.4/477.5 → 254.6/435.9 | 506.0/626.8 → 504.4/625.8 | 44331 → 48151 |
| Switched | 15.8/49.1 → 18.4/51.0 | 320.7/483.7 → 264.2/440.7 | 506.0/626.8 → 504.4/625.8 | 44301 → 48242 |
| Attachment removed | 14.4/47.7 → 18.0/50.8 | 320.9/483.5 → 283.1/449.5 | 506.0/626.8 → 504.5/625.9 | 44293 → 48164 |
| Two members left | 14.5/47.3 → 16.2/49.3 | 336.3/490.5 → 301.7/451.4 | 207.3/259.1 → 200.2/253.2 | 44001 → 47850 |

- Staged to output CPU seconds (user + kernel) were 2.531 → 2.438 host, 5.218 → 3.687 WebView2 and 4.235 → 4.000 other. WebView2 private growth was 76.90 → 26.10 MiB. Host growth increased from 2.28 to 5.38 MiB. One additional post-change run e79d88ed saw 4.250 WebView2 CPU seconds and 18.57 MiB growth but started staged at 386.55 MiB. Process values include automation and runtime variability. No stable absolute savings inferred for WebView2, Rust, system commit or immediate OS reclamation on removal.
- Confirmed by measuring JSON.stringify for objects with inputs and draft during output. Same 360 calls, 54,208,080 → 52,380 result characters (over 99.9% less), 110.1 → 1.2 ms inside stringify. Additional run also produced 52,380 characters in 2.1 ms. These are cumulative transient serialization costs, not simultaneous heap bytes or IPC volume. The 45 repeated base64 copies account for 54,155,700 characters. The production bridge counter did not intercept calls reliably. No native IPC savings claimed.
- Both runs had 900 tabView reads and 250 xterm write-parsed callbacks during output. Connected render callbacks were 63 → 61 and detached callbacks zero in both. All four buffers held 15 help results each. One URL created and revoked per preview cycle. Other child count dropped from 11 to 5. No capacity or history limits changed.

- Native e79d88ed recovered the thumbnail and unsent draft but failed an immediate displayed-row assertion after replacement. The old help tail could satisfy its buffer predicate before fresh rendering. In 414db360, with unchanged product code, required exactly 15 retained results after renderer crash, then a new result, visible buffer content and rendered /troubleshoot in positive-height DOM rows. Passed with 23 displayed rows, restored 127 × 57 fixture thumbnail (width checked) and exact draft. No cleanup failures.
- Native runner-view-replacement 38d1f8db passed before edits on producer 7d78701b5f55c56c07fc61a42b634a713acbc19e. Reused reports 680 and 682 for unchanged PTY identity, stale epoch rejection, manual and browser recovery, retry exhaustion, and completion during absence yielding one Task Published card without duplicate on second recovery. The new native check targets the changed composer path. It does not rerun an actual provider Task.
- TypeScript and native builds passed. Focused npm run test:e2e passed 15 distinct Chromium cases across log-viewport, composer-attachments, runner-attachment, runner-pty-provenance, pty-viewport and work-notifications. Checked follow and history scrolling, search, selection and clipboard copy, exited logs, tab switches, Korean/English rendering, colors and contrast, geometry, staged and submitted attachments, ordering, replay, gap warning, command reconciliation and one-time success and failure notifications. The first batch had 9 passes and one failure because the new capacity rejection test emitted the expected console diagnostic. The corrected test checks that exact diagnostic, forwards unexpected errors and verifies rollback, retry, exact byte changes and removal. Both attachment cases then passed. git diff --check and LF checks passed.

## 5. User Verification Message
- Keeping a pasted image in a Runner while several tabs print output now avoids repeated copies of the image in unchanged checkpoints. A renderer crash preserved the image, draft and terminal history. Memory readings varied across runs and the Rust host did not show a consistent improvement. No manual action is required.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"684","task_workload_id":"0cd71bb780694f6aa0356d029c44dc01"}
<!-- TASK_END_RUNTIME_METADATA_END -->
