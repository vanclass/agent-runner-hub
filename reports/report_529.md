# Session Report

## 1. Task Info
- Task Number: 529
- Task Title: macOS Hub drag-and-drop feasibility in GitHub Actions
- Task Title (KR): GitHub Actions에서 macOS Hub 드래그 앤 드롭 실현 가능성 검증
- Summary: Establish the macOS native observation boundary and evaluate file-only interception with the existing Hub probe and opt-in CI.
- Summary (KR): 기존 Hub 프로브와 수동 CI 실행으로 macOS 네이티브 관찰 범위를 확인하고 파일 드롭만 처리하는 방안을 평가한다.

## 2. Work Plan
- Reuse reports 526 and 527 and trace the existing macOS lane, isolated Hub build, WebDriver and process ownership.
- Prepare a manual-only Apple Silicon experiment. Check the available desktop, input and capture capabilities and observe native WKWebView startup before testing the Tauri/Wry drop boundary.
- Compare baseline and candidate in the same environment where supported. Preserve native file URLs and paths, classify each observation by its input method, and retain the CI revision and artifacts.
- Gate production changes on matching native text and file/folder evidence. Record precise prerequisites and remaining claims if execution or native interaction is blocked.

## 3. Work Summary
- Added the opt-in `macos_drag_probe` input to Hub development checks. It selects the existing Apple Silicon runner image and reuses the staged Hub build, isolated profile, native WebDriver, nonactivating renderer probe, and exact process teardown. Ordinary CI keeps its existing build and test matrix.
- Added read-only macOS console, display, event-posting, event-listening, Accessibility, and screen-capture preflights. The named AppKit pasteboard fixture checks file URL extraction for text resembling a file URL, a web URL, and a mixed file/folder transfer payload containing spaces, Unicode, and a text item. It compares the original absolute paths in order. The job retains host and Hub logs and any renderer evidence through the existing Actions artifact path.
- Traced the failure boundary in Wry 0.57.4 and tauri-runtime-wry 2.12.5. Tauri returns true for every phase even when the native pasteboard produces no file paths. Wry then skips the WKWebView superclass. Its update fallback can also turn the superclass's None into Copy. A JavaScript filter or a change limited to the final drop leaves that native negotiation in place. [Tauri callback](https://github.com/tauri-apps/tauri/blob/tauri-runtime-wry-v2.12.5/crates/tauri-runtime-wry/src/lib.rs#L4786-L4821) [Wry macOS destination](https://github.com/tauri-apps/wry/blob/wry-v0.57.4/src/wkwebview/drag_drop.rs#L20-L138)
- The minimum candidate is a macOS Wry destination dispatch change. Classify the session by readable native file URL or supported legacy filename data. Forward text-only enter, update, exit, and perform directly to the WKWebView superclass and preserve its operation result. Keep existing native file URL extraction, original absolute paths, coordinates and Tauri events for file-bearing sessions. The existing Hub router can then retain its composer and Video Editor destination selection. No candidate dependency build or production integration was made before native baseline evidence.
- Updated the existing native automation specification with the opt-in workflow and its evidence boundary. Its existing index route remains valid. Reports 526 and 527 and the Windows source are preserved.

## 4. Validation Evidence
- **Historical macOS execution.** GitHub Actions run 47760439416, Apple Silicon job 146433408626, passed on `macos-15` for `aarch64-apple-darwin` at `a061e47277f6bc6ac2eb0e54dbf7fcff6e811d75`. The actual job log shows Tauri 2.12.2, Wry 0.57.4 and tauri-runtime-wry 2.12.5, with 127 Hub library tests passed and 4 ignored. The filtered macOS build log had no WebView2 compilation entry. The retained arm64 process-containment artifact 16034475151 pertains to that workflow's containment fixture. It did not exercise WKWebView startup or drag. [Apple Silicon job](https://github.com/vanclass/agent-runner-hub/actions/runs/47760439416/job/146433408626)
- **Requested dispatch blocked.** `gh workflow run hub.yml --ref scm/529 -f macos_drag_probe=true` returned HTTP 422, `No ref found for: scm/529`. The branch run query returned an empty list. The published workflow has no input or patch intake for the local code. Runner-owned publication of a ref containing the workflow and fixture is required before dispatch. No experiment run ID, experimental tested revision or experiment artifacts exist yet. [GitHub workflow dispatch contract](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
- **Local checks.** All 23 native platform and lifecycle fixture tests passed on Windows after installing locked npm dependencies in this checkout. The workflow selector, ordinary job preservation, Bash syntax, artifact paths, encoding and whitespace checks passed. The Swift fixture was not compiled or executed on Windows.
- **Unverified native observations.** Hosted console access, authorized event delivery, screen observation, owned WKWebView startup and named pasteboard results await the approved ref. The named pasteboard fixture exercises AppKit object reads and WebDriver observes the owned renderer. Neither sends a native drag. There is no observed baseline drop, textarea result, candidate result, mixed native file/folder routing, original Hub attachment path delivery, internal or external text transfer, caret insertion, preview, cursor feedback, cancellation or Finder gesture. Simultaneous text and file support remains unestablished.

## 5. User Verification Message
- Dispatch the Apple Silicon probe with `macos_drag_probe=true` once Runner publishes the experiment revision. Inspect the host preflights, pasteboard checks and owned renderer result. If an authorized desktop can deliver foreground input to fixture-owned windows, capture a working AppKit control transfer and then the unpatched Hub baseline. Compare the isolated Wry candidate on the same host using a separate text drag and a mixed file/folder drag, checking caret insertion and exact paths at the shared attachment destination. Exercise Finder, internal and external text gestures, feedback and cancellation where the native path supports those observations. Keep production integration gated on that comparison.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"529","task_workload_id":"c71b0924c58b4964b62eadffbb5497f9"}
<!-- TASK_END_RUNTIME_METADATA_END -->
