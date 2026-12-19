# Session Report

## 1. Task Info
- Task Number: 823
- Task Title: Retain one paused Video Editor workspace in the Hub
- Task Title (KR): 허브에서 일시 정지된 동영상 편집 작업 공간 유지
- Summary: Separate dismissal from source release, reuse valid media readiness and measure the cost of retention.
- Summary (KR): 편집기 숨김과 동영상 닫기를 분리하고 유효한 미디어 준비 상태를 재사용하며 유지 비용을 측정한다.

## 2. Work Plan
- Trace menu, modal, media operations, file ownership and exit. Keep one editor mounted after first use and suspend its interaction and playback when hidden.
- Add explicit source release, guard installation changes and preserve replacement and save ordering.
- Exercise focused renderer and Rust checks, measure isolated Windows WebView2 lifecycle stages with real video, and document verified results and gaps.

## 3. Work Summary
- Before the change, ApplicationMenu mounted a new VideoEditor for each invocation. Its VideoMedia ID identified native Status, which resolved the installation, created Session and drop selection, ran Runner status and returned extensions. Each chooser selection or admitted drop opened a candidate handle and ran Probe. Native Close cleared the handle, selection and session, and React unmount retired the workspace. This baseline comes from source and the former close assertions.
- ApplicationMenu now mounts once on demand. HubDialog and HubModal end each presentation and restore focus while the same VideoEditor owns readiness, operations and source. EditedVideo retains the timeline and selection under the asset key. This preserves player and cache identity without serializing or rebuilding the edits. A separate state snapshot would have needed to synchronize pending seeks, proposal identity and media resources.
- Hide waits for foreground work and preserves the second dismissal for export review. It suspends transport, holds, gestures, menus, decoder batches and drop admission. Bounded diagnostics and in-flight seeks can settle paused. Automatic reload waits while busy. Reopening reattaches layout observation. Close video validates the asset key, revokes native access, and retires the keyed subtree. Successful inspection commits replacement. Hub exit and main-window destruction still go through native shutdown. Tray hide and minimize do not call shutdown.
- Rust Service keeps an in-memory readiness hint from successful status or installation. Resume compares the canonical installation and sizes and modification times for the managed Python, media entry, runtime, catalog, active record and selected executables. These are change indicators only. Runner hub_service.py still calls video_edit_status for both probe and edit. The native session mutex and renderer pending operation serialize mutations of one asset, chooser and save result. No speculative parallel work, eviction, history, persisted workspace or persistent media process.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Updated the existing docs/implementation_specs/video_editor.md via IMPLEMENTATION_SPEC_INDEX.md for the changed lifecycle in src/hub/ApplicationMenu.tsx, src/hub/videoEditor and src-tauri/src/video_editor. The existing tests/e2e/video-editor.spec.mjs and tests/native/webdriver/video-editor.mjs routes remain applicable.

## 4. Validation Evidence
### Focused checks

- Fresh npm ci and test:e2e:prepare succeeded with Playwright 1.56.1 and Chromium 141. TypeScript noEmit passed. The native build used the project's Vite frontend (chunk size warning). node tools/hub-native.mjs test --test-filter video_editor passed four Rust checks for asset ranges, exact drop admission and delivery diagnostics. The installed Runner export case was ignored by this selector.
- The first combined browser batch timed out at 120 seconds with 42 passes, six failures and 74 not run. Fixed the old close response in the Hub drop mock and opted the shell tests into their existing event fixture to resolve missing transformCallback errors. The longer batch passed 106 cases for Video Editor, Hub drops and Runner tab menus, including shared context menus. A 19-case follow-up passed 18 including Hub shortcuts but exposed stale readiness on changing Runner. Open now requires the bound root and release explicitly checks the new installation.
- After that fix all 58 editor and drop cases passed, including installation switching, explicit install, decline, canceled and failed replacement, Fast and Exact, primary and secondary timeline interactions, split inspection, ranges, whole and selection export, fullscreen, Escape priority, save review and published output with delivery errors. Three new or extended tests passed for hiding during a proposal, held playback scrub and deferred recovery. Nine shell, backdrop and readiness failure tests and four composer backdrop tests passed. The renderer uses scripted native commands and controlled playback events.
- Chromium compared four segments split at source 8, 9 and 10 s, selection [yes,no,yes,no], marks at 8.5 and 11.5, Fast, MOV, reduced volume, mute, 1.25× and position 9.5 before and after hiding and switching Runner tabs. The separate ten-cycle test preserved one identical paused video node across alternating viewport sizes. Counts were one status and one open followed by ten hide/resume pairs, zero installs, then one new status on simulated runtime change. Scripted drop returned to the Hub attachment owner. Pending seeks settled without overlap.
- npm run test:i18n failed one of four tests. The same catalog checker on HEAD and edited files reported exactly two unused keys, lifecycle.observationDiagnostic and runtime.control.compatibility, unrelated to Video Editor. The new keys added no diagnostics. UTF-8 and LF preservation checked on edits, git diff --check passed.

### Windows WebView2

- First visible-at-creation attempt a1a5b29d observed a hidden HWND before readiness. Fixture shutdown required force, released its listener, and provided no acceptance data. Switched to the focus-required fixture's standard nonactivating display after readiness.
- Invocation 2248bfae-5917-4056-a38f-2a9021558a25 passed. Isolated Windows debug Hub, PID 22536, WebView2 159, installed Runner and tools, no submitted work. Computer Use selected the generated local MP4 twice through the real chooser. The existing WebDriver fixture exercised DOM controls. The clip was 1280×720 H.264 VFR, 23.96 s video with 24 s AAC and three eight-second color bands. This small 235,227-byte fixture exercises decoding and seeking but cannot predict costs for long 4K projects.
- From Tools menu item click to enabled Open video including driver waits, cold 2,051 ms. Reopens in ms were 23, 25, 31, 23, 26, 22, 30, 28, 25, 25 (median 25). Watched distinct hub-video request directories in the isolated temp profile from Hub setup. Zero before opening, one after initial status, two after first probe, still two after ten cycles and release, three after a second explicit open. This counts service exchanges by the adapter's one-directory-per-invocation contract. Operation names follow the exercised path. No native install or export in this measurement. No separate subprocess trace.
- After cuts at 10, 12, 16 and 20 s and removal of [10,12), both snapshots showed video-0.mp4 at 6 s paused, edited boundaries 0 / 10 / 14 / 18 / 21.96, selected segments 1 and 3, In 2 and Out 14.96, Exact MP4, 1.25×, volume 0.95 and mute. First hide through cycle ten retained one dialog, one preview load and the same seven cumulative video element creations including thumbnail batches used while editing. No media errors. No exact listener census or per-session native object counter.
- Before editing and again after cycle ten, a rapid seek input burst ending at 7.6 followed by period/comma stepping returned 7.8, 8, 8.08, 8, 7.8, 7.6 s, all settled. FFprobe confirmed those PTS. Eleven thumbnail centers sampled four red, three green and four blue before and after reopening. The earlier spontaneous failure and incorrect later red thumbnails were separately absent here. Neither is proven eliminated. These are scripted WebView2 inputs, clock and pixel observations, without physical rapid dragging or independent presented-frame callbacks.

### Resource observations

Windows raw process counters for the Hub and its WebView2 descendants, each PID once. After about 1.8 s settling per stage, CPU is summed processor time over roughly 3 s as a percentage of one core. Memory is MiB of private bytes and private working set to avoid double-counting shared pages. GPU counters are dedicated and shared usage reported separately for the matching WebView2 GPU PID 31836. They cannot isolate decoder allocations or establish unique physical GPU residency. Handles are total Hub handles.

| Stage | Processes | CPU % | Private | Private WS | GPU dedicated | GPU shared | Handles |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Hub idle | 7 | 4.27 | 265.45 | 192.09 | 38.3 | 63.0 | 399 |
| Empty | 7 | 15.53 | 297.37 | 220.13 | 72.9 | 39.9 | 404 |
| Loaded paused | 8 | 8.53 | 276.53 | 168.00 | 38.7 | 52.0 | 767 |
| Hidden edited | 8 | 0.95 | 319.57 | 171.53 | 69.1 | 51.3 | 770 |
| Reopened | 8 | 0.00 | 335.14 | 190.49 | 69.9 | 71.0 | 763 |
| Cycle 5 | 8 | 1.43 | 334.96 | 198.47 | 61.3 | 62.0 | 763 |
| Cycle 10 | 8 | 0.00 | 346.08 | 210.81 | 62.9 | 62.0 | 763 |
| Close video | 8 | 0.47 | 316.42 | 191.45 | 71.6 | 15.4 | 762 |
| Second video hidden | 8 | 1.30 | 314.22 | 165.95 | 62.3 | 44.7 | 784 |

- Hidden edited usage was 54.12 MiB above idle private bytes and 22.20 above empty. Browser allocations, chooser initialization, an extra process and startup transients confound direct decoder attribution. CPU readings are short samples. First reopen to cycle ten rose 10.94 MiB private and 20.32 MiB private working set, with flat handle count and no new loads or decoder elements. Private bytes fell 29.66 MiB on release but remained above baseline. WebView2 can keep allocated memory. This is insufficient to establish a progressive leak or a stable long-run ceiling. Defer automatic eviction. Profile a longer run with large sources under memory pressure before trading away retained edits.
- Exclusive read access succeeded before opening, failed while loaded or hidden and succeeded after Close video. The former URL returned HTTP 404. Reopening a video and hiding again blocked exclusive access until the fixture requested real Hub exit. The process exited 0 without force, its listener and profile were released and exclusive access succeeded. Both native input leases settled. The fixture used its standard synthetic exit trigger.
- Native replacement and a physical OS drop, multiple displays, real export publication, installation mutation, tray/minimize interactions and the original intermittent footage were not exercised in this isolated run. It used the chooser, one monitor, synthetic media and a functioning installed runtime without modifying the user's tools. Replacement, cancellation, installation responses, resize and drop routing have renderer coverage. Native replacement commit and tray behavior were inspected in source. The shared dialog backdrop checks also passed for generated previews, attachments, setup and help.
- The initial combined scratch cleanup command was rejected before execution. After verifying ownership, individual literal-path removals cleared the task helpers, sample and settlement markers. Native probe evidence remains under the fixture owner.

## 5. User Verification Message
- Open Tools → Video Editor and edit a video. Use the windowed X to return to the Hub. Open the editor again to continue paused. Choose Close video to release the file and clear the timeline. Quit the Hub to discard the in-memory session. The measured retention cost does not justify a timer on this evidence.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"823","task_workload_id":"075dc2dbdf7e446b80f51c3d8e19aed1"}
<!-- TASK_END_RUNTIME_METADATA_END -->
