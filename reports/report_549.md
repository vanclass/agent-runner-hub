# Session Report

## 1. Task Info
- Task Number: 549
- Task Title: Verify native macOS Hub drag after the coordinate correction
- Task Title (KR): 좌표 수정 후 macOS Hub 네이티브 드래그 검증
- Summary: Run the published Apple Silicon drag experiment and integrate the minimal macOS Wry correction if both Hub surfaces pass core acceptance.
- Summary (KR): 게시된 Apple Silicon 드래그 실험을 실행하고 Hub의 두 화면이 핵심 검증을 통과하면 최소한의 macOS Wry 수정을 통합한다.

## 2. Work Plan
- Reuse report 547 and the applicable earlier results. Verify the published coordinate correction and check for a matching opt-in run before dispatching the existing workflow.
- Inspect native pointer delivery, trusted events and the core result for Single Entry and Runner. Check insertion, source selection, Undo/Redo, original mixed paths and attachment ownership. Track Escape, external preview and Finder separately.
- If core acceptance succeeds, apply the demonstrated change at the smallest maintainable macOS Wry dependency boundary and check licensing, affected builds, Windows isolation and shared drag ownership.

## 3. Work Summary
- Reused [task 547](report_547.md) and its applicable predecessor evidence. Published `main` at `85eb4842c1a31f60682af635c106ce74feca48b0` included the task 547 coordinate correction with identical probe and workflow files. GitHub showed no existing matching opt-in run. Dispatched `hub.yml` once with `macos_drag_probe=true` and confirmed the job checked out that exact revision.
- The candidate built and ran both native gestures on Apple Silicon. Trusted presses missed the selected text on both surfaces, and the core result failed the text and history checks. Native mixed drops and attachment ownership passed on both surfaces.
- Production integration remained conditional on successful core acceptance. This task changed only this report. The Wry dependency, Windows bridge, and shared drag and attachment code received no edits. No specification contract changed.

## 4. Validation Evidence
- [Actions run 47794514144, attempt 1](https://github.com/vanclass/agent-runner-hub/actions/runs/47794514144/job/146544796345) ran on macOS 15.8.2 (24H232), arm64. The build reached `hub-ready` with the real Tauri listener and a fixture-backed PTY. The [artifact 16049150474](https://github.com/vanclass/agent-runner-hub/actions/runs/47794514144/artifacts/16049150474) retained the trace, both Hub-window captures, and `core-result.json`. The ZIP matched GitHub's SHA-256 `41a1ec9542b3b831bab70dfc9c7f4c623d3889c644f07e70ca08ce7ab8ffdf06`.
- **Coordinate targeting.** At unit page zoom, backing scale, and device pixel ratio, the WKWebView bounds were 883 × 665 AppKit points and the visual viewport was 883 × 637 CSS pixels with zero visual offsets. The Single Entry source requested approximately (494.8, 170.5) and received a trusted press at (494, 149). The Runner source requested approximately (283.1, 101) and received (283, 77). The trusted presses establish native delivery and show that the proportional mapping misses both source selections. The mapped local Y values exceed the observed DOM Y values by about 28–29 pixels, consistent with a vertical origin offset on this host.
- **Text and history.** Both traces have a trusted pointer press and no trusted text `dragstart`, `drop`, or insertion event. The source selections changed and both composers stayed at `LEFT|RIGHT`. The history step did not issue Undo/Redo because the expected insertion and focus were absent. Core returned `passed: false` for both insertion/selection checks and both history checks. The run leaves caret placement, selection preservation during a correctly targeted drag, and Undo/Redo behavior unverified.
- **Mixed file and folder drops.** Each native AppKit drag began and ended with Copy. Each Tauri drop and attachment list matched the exact ordered source paths for `a file.txt`, `folder`, and the Unicode filename `café.txt`. The companion text left both composers unchanged. Single Entry and the active Runner tab kept their separate attachment lists after navigation.
- **Separate observations.** The Escape attempt recorded a trusted text dragover at (291, 540) inside the textarea, from a requested point near (291.5, 544.25). The AppKit operation ended with no drop and unchanged state. `endedWhileHeld` was false, so Escape cancellation before release remains unverified. The captures cover the Hub window only. External preview, Finder ingress, and installed-Runner behavior remain unverified.
- **Platform scope.** The probe resolved registry Wry 0.57.4 for ordinary Windows x64 and Apple Silicon, and path-patched Wry for the staged candidate. The opt-in run skipped the ordinary platform matrix. [Task 546](report_546.md#4-validation-evidence) and [task 538](report_538.md#4-validation-evidence) retain their earlier build, dependency, and license evidence. There was no integrated production build to validate.

## 5. User Verification Message
- The Actions artifact records native delivery on both Hub surfaces and successful mixed-path attachment ownership. A follow-up native run needs to hit each observed source selection and the intended composer position before the Wry integration decision can change. The recorded vertical offset is specific to this run. Escape while held, external preview, and Finder require their own observations.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"549","task_workload_id":"fc9ef7be85c546d09f857ad22f64b548"}
<!-- TASK_END_RUNTIME_METADATA_END -->
