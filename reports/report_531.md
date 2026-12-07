# Session Report

## 1. Task Info
- Task Number: 531
- Task Title: Exercise native macOS drag delivery in GitHub Actions
- Task Title (KR): GitHub Actions에서 macOS 네이티브 드래그 전달 검증
- Summary: Verify the published Swift startup budget and prepare a native comparison of baseline and file-only interception on Apple Silicon.
- Summary (KR): 게시된 Swift 시작 시간 제한을 확인하고 Apple Silicon에서 기존 드롭 처리와 파일 전용 처리의 네이티브 비교를 준비한다.

## 2. Work Plan
- Reuse reports 527, 529 and 530. Verify the published startup budget through the existing opt-in workflow and retain the exact run evidence.
- Exercise real pointer input with an AppKit positive control before comparing baseline and file-only interception. Use a smaller Tauri and WKWebView fixture for the comparison if Hub startup is blocked or cannot provide the matched observation.
- Compare textarea insertion and unchanged native file/folder paths. Keep the experiment isolated from production and distinguish native delivery, renderer behavior and Hub attachment routing.
- Run focused checks and record the exact post-publication dispatch and evidence needed for any observations that remain pending.

## 3. Work Summary
- Reused reports [527](report_527.md), [529](report_529.md) and [530](report_530.md). Dispatched the previously untested published task 530 revision once. The revised Swift owner budget allowed compilation and Hub launch. The existing nonactivating probe then stopped at a foreground-window ordering assertion.
- Kept the opt-in Apple Silicon job and evidence upload. The new fixture starts the real Tauri and WKWebView dependency path and requires a tagged Core Graphics pointer gesture to complete an AppKit control transfer before comparing text and mixed file/folder drops. It records native source completion, Tauri drop paths and textarea changes independently.
- The AppKit control correlates source and destination session numbers. The fixture starts from the delivered mouse-down, waits for AppKit to begin the drag, and checks whether Escape ends it before mouse-up. It requests a hover image scoped to the owned WKWebView window while the button is held. The window capture contract leaves the compositor's separate drag image and operation badge unverified. [AppKit drag initiation](https://developer.apple.com/documentation/appkit/nsview/begindraggingsession%28with%3Aevent%3Asource%3A%29?changes=_2&language=objc) [ScreenCaptureKit window filter](https://developer.apple.com/documentation/screencapturekit/sccontentfilter/init%28desktopindependentwindow%3A%29.md)
- Applied the file-only candidate only to a disposable Wry 0.57.4 copy. Text-only enter, update, exit and perform go directly to WKWebView superclass methods and retain their return values. File-bearing drags retain the existing Wry extraction and Tauri callback. The production Hub composer, attachment router, dependency declarations and Windows native code are unchanged.
- Updated the existing native automation specification reached by the project index. The AgentRunnerHub Project policy index had no applicable leaf.

## 4. Validation Evidence
- [Published run 47766812305](https://github.com/vanclass/agent-runner-hub/actions/runs/47766812305/job/146453786182) tested `aec5b99f3ebe443fa3249da09e993e72b0259320` on macOS 15.8.2 arm64. The artifact records owned Hub PID 6286 and a visible native window. At 14.63 seconds the case failed in prerequisites with `Foreground window must be above the test window` and `foregroundAbove: false`. Non-forced teardown stopped the process and released the listener. Swift owner compilation and Hub launch passed. Renderer and native input observations had not started.
- Downloaded [artifact 16037515057](https://github.com/vanclass/agent-runner-hub/actions/runs/47766812305/artifacts/16037515057) and matched SHA-256 `d7b4811cbb78af32e773f59083c0a1fdf9901d1f92cb16d8719304e30579fdc5`. The old lane repeated the prior host and named pasteboard results as part of the same run. The new lane omits that repeated check.
- Windows focused checks passed for three native platform cases and four Chromium Hub routing cases, including inactive composer ownership, Video Editor priority and deduplication. The routing tests supply simulated Tauri events. Native Windows acceptance remains in reports 526 and 527.
- Local checks verified the unchanged ordinary CI matrix, opt-in selection, Bash syntax, pinned Tauri 2.12.2, tauri-runtime-wry 2.12.5 and Wry 0.57.4 dependency graph, and candidate patch application in an isolated copy. Synthetic receipts exercised both comparison branches and confirmed rejection of missing paths and ambiguous cancellation. Compilation and runtime of the new fixture require the Apple Silicon job.

## 5. User Verification Message
- After Runner publishes a branch containing task 531, dispatch `gh workflow run hub.yml -R vanclass/agent-runner-hub --ref <published-branch> -f macos_drag_probe=true`. Verify the run's `headSha` matches the published task 531 revision and inspect `macos-drag-comparison.log` in the retained artifact.
- Check that the AppKit positive control receives the source text before interpreting the A/B results. Compare empty-path text consumption in baseline with exact candidate caret insertion and the identical ordered original file and folder paths in both modes. Inspect the Escape receipt and any retained in-drag window pixels separately. Actual native delivery, text and file coexistence, compositor preview and cursor feedback, and Finder-to-Hub acceptance remain unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"531","task_workload_id":"0dc354b302da4fc28cddf4d1e024ce7b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
