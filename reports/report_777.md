# Session Report

## 1. Task Info
- Task Number: 777
- Task Title: Verify Codex Markdown placement and renderer costs on Windows
- Task Title (KR): Windows에서 Codex 마크다운 배치와 렌더러 비용 검증
- Summary: Compare the original and corrected placement logic in the displayed Hub during cursor retreat, delayed delivery and page reuse.
- Summary (KR): 화면에 표시된 Hub에서 커서 후퇴, 지연 전달 및 페이지 재사용 시 수정 전후의 배치 로직을 비교한다.

## 2. Work Plan
- Review the previous fixtures and measurements. Extend the isolated mixed-resize probe to verify snapshot truncation, emphasis, table structure and retained content. Run matched Windows comparisons, check integrity controls and renderer release, and document variation and observation limits.

## 3. Work Summary
- Extended the existing Windows mixed-resize case and staged producer in tests/native/webdriver/{work-pages.mjs,mounted-runner.mjs,task-recovery-bootstrap.py}. The probe adds a trailing terminal newline to the completed frame before journal publication. It holds the last real fragment at RunnerContent.accept, releases it unchanged through the same reader and observes the receipt, snapshot, DOM and row guards. Added a same-length mismatch alongside the missing-line control in tests/e2e/work-pages.spec.mjs.
- No production changes. The work-page capture, placement cache, viewer reuse, coalescing, provenance checks and Runner sources are unchanged. No specification impact. The implementation_specs index under docs still routes work pages and native automation to runner_terminals.md and native_automation.md. The documented src/hub/pageContent.ts contract, staged probe and representative test paths remain accurate. Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No retrieval or request change, so no project leaf applied.
- Used project-owned native probe builds and a temporary measurement driver. No standing profiler or new diagnostic stream. Verified git diff --check, strict UTF-8, LF, no BOM and unchanged spans against the original Git blobs.

## 4. Validation Evidence
### Windows reproduction

- Compared 5a17156d (isolated original source) with 7ba8b0c6 (assigned checkout). Only production delta was src/hub/pageContent.ts. Both used npm ci, the same native probe build owner, Tauri debug WebDriver overlay, real displayed nonactivating WebView2, isolated profiles and ConPTY. Final series used the same staged Workspace HEAD 1face4a8f. Used pageCase with mixed-resize and the project's createEnvironment to run the full corrected interaction and fresh measurement cases. Measurement case success denotes completed observations, even for the deliberately failing original.
- The 1,296-character sanitized response arrived in 512/512/272 pieces. The staged presenter preserved both code spans. The test held the final fragment at the consumer until the complete journal-backed final receipt had a committed boundary. It passed CSI 2A through the mounted presentation writer, then sampled PageCells and released that same event. The initial cursor and exclusive end were 144, with 145 captured rows. After retreat the cursor was 142 and length 143, below end. All 143 surviving strings matched exactly and the two omitted rows were empty. This is the Chromium condition. The test restored the append point and parsed a thread notice and ordinary output. The complete committed row prefix stayed identical and the receipt guards remained valid.
- **Original** (e800ce88, three runs). At release and after output the earlier Verified control survived alone. Neither target strong element appeared. The last table was the earlier two-column Ability / Score table. Both literal double asterisks and alignment syntax were visible and remained on retained visits.
- **Corrected emphasis** (1604ce2a). Both WG4 Runner is implemented and partially verified. and Authenticated validation remains incomplete. appeared as strong text. No literal emphasis. **Corrected table** had Execution, Observed tokens and Outcome with four three-cell body rows and no literal alignment. Both passed at retreat and after output in the resize case and three timed runs.
- **Retained pages** passed. The corrected probe checked both formats, the earlier control and six decoded previews through 92×25, 99×28, maximized 151×30 and restored 86×25. After completion the new work was independent and both visits to page 2 on 2 → 1 → 2 preserved the message. The longer navigation cases also showed both formats on first and last historical visits.
- Chromium npm run test:e2e focused work-pages.spec.mjs selections passed 17/17 (completed Task Markdown and WG4, 08fc276a) and 4/4 (late work binding, e27ed756). Missing and changed bodies, wrong workload, incomplete and incorrect anchors, missing commit, conflicting ranges and rewrites stayed rejected.

### Renderer measurements

- Three fresh profiles per version, corrected series first. Same 86×25 live terminal with eight records, mixed controls and three image resources. Added 4,000 cyan-labelled rows through the mounted writer. Waited for Row 3999 and 1.5 s, then ran three blocks of 100 changing progress writes with parser acknowledgments, two animation frames and a scrollHeight read per update. Each group of 20 verified the last progress text. Rotated to independent work, warmed one history round trip and measured three blocks of eight 2 → 1 round trips (48 switches), checking page identity, last row and images. A final visit preceded deletion and a nominal nine-second idle. No forced collection.
- Used Task 761/766 parent-filtered CIM and Get-Process. Required exactly one WebView2 browser under the owned Hub PID and one renderer child with --type=renderer. Checked creation FILETIME on every sample. Only that renderer's cumulative CPU and PrivateMemorySize64 are included. These cover the shared UI, excluding Hub-native, browser, GPU and unrelated processes. Elapsed time includes WebDriver and sampling overhead. Task 770 informed equal-occupancy and release comparisons. Prior hidden, differently paced, multi-job or Chromium results were not pooled.

| Build | Hub / browser / renderer PID | Updates CPU / wall s | Navigation CPU / wall s | Private MiB at load / 100 / 200 / 300 | Warm / 8 / 16 / 24 trips | Deleted / settled MiB |
| --- | --- | --- | --- | --- | --- | --- |
| Original 1 | 35368 / 37508 / 12180 | 3.375 / 5.918 | 6.531 / 7.195 | 149.2 / 156.5 / 171.7 / 190.9 | 219.2 / 332.7 / 409.1 / 405.9 | 406.9 / 118.5 |
| Original 2 | 6376 / 26500 / 14792 | 3.219 / 5.987 | 6.500 / 7.087 | 164.9 / 167.6 / 176.2 / 187.6 | 214.5 / 286.4 / 401.5 / 401.2 | 402.1 / 402.1 |
| Original 3 | 16616 / 20472 / 776 | 2.313 / 5.882 | 3.094 / 3.578 | 157.4 / 173.9 / 179.1 / 180.1 | 197.0 / 324.0 / 371.4 / 369.6 | 370.5 / 370.4 |
| Corrected 1 | 18064 / 4920 / 38432 | 1.859 / 5.666 | 3.234 / 3.882 | 162.0 / 164.1 / 173.0 / 185.0 | 208.7 / 361.2 / 366.7 / 370.3 | 371.9 / 371.8 |
| Corrected 2 | 30060 / 5288 / 20648 | 1.984 / 5.734 | 3.063 / 3.551 | 164.3 / 166.1 / 174.9 / 186.4 | 212.0 / 285.0 / 367.9 / 369.4 | 371.2 / 371.2 |
| Corrected 3 | 38272 / 9032 / 36292 | 3.125 / 5.855 | 6.141 / 6.723 | 165.4 / 169.1 / 179.3 / 190.7 | 216.6 / 287.5 / 403.2 / 410.9 | 403.9 / 124.0 |

- **Performance** showed no material regression for this workload. Update and navigation CPU ranges overlap. Navigation took roughly twice as long in some runs of each build. Lower corrected medians do not establish a speedup. End-of-update commit overlapped at 180–191 versus 185–191 MiB and end-of-navigation at 370–406 versus 369–411 MiB. Sampled peaks miss intervening allocations.
- Deletion reduced nine records to eight, image placement keys from three to zero and removed the viewer in all six runs. The live terminal refitted to 86×21. Idle CPU deltas were 0–0.141 s over 9.31–9.39 s. Only one run per version shed most private commit in this window. All six renderer identities were gone after owned shutdown. This verifies page resource release and process exit, not prompt allocator reclamation, a heap bound or long-session stability.

- **Exploratory checks excluded from comparison.** The first Windows probe reached length 143 against end 143, so the staged frame needed the extra blank. An initial original-build setup missed windows-owner.ps1, resolved by including the probe tools. A PowerShell warning interrupted dependency setup, resolved with npm ci at error log level. An early corrected series rendered at the cut but lost formatting after output once in three runs. It lacked post-write guard evidence. A cursor-only stdout signal timed out without the required observed retreat. Subsequent separate cursor checks saw a missing cut and length 145 instead of 143. The final probe waits for startup writes and fitting to settle, samples at parser completion and verifies the append position and intact rows. The transient loss did not recur with these controls. Its exact cause remains unproven. No confirmed failure with intact evidence remained.
- **Limits.** The delay is test-controlled after native delivery. The cursor and follow-up packets enter the mounted Hub parser directly. This establishes placement on displayed Windows with a real ConPTY publication, not that a live provider or ConPTY emitted that timing. Task 776's historical evidence lacks Hub cursor and subscription decisions. No authorized isolated live Codex target carrying this sequence was available. Installed probes require separate disposable work and cannot establish the historical sequence. No shared session was attached and Task 6925 was not rerun. No physical input or multi-hour observation.
- Removed temporary scripts and archives. Execution policy rejected recursive cleanup of the isolated original build, including the verified literal path. The ignored temp/original777 directory remains in this worktree.

## 5. User Verification Message
- The Windows probe reproduced the formatting loss on the original build. The corrected build preserved both bold paragraphs and the table through subsequent output, resizing and page navigation. No material renderer regression appeared in the focused comparison. Historical timing, live-provider behavior and long-session memory remain unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"777","task_workload_id":"3731d6db837a4485beb8ba2c7c1f3e51"}
<!-- TASK_END_RUNTIME_METADATA_END -->
