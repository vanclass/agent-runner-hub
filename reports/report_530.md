# Session Report

## 1. Task Info
- Task Number: 530
- Task Title: Execute the Apple Silicon Hub drag feasibility probe
- Task Title (KR): Apple Silicon Hub 드래그 실현 가능성 프로브 실행
- Summary: Run the published macOS experiment and establish which parts of native drag and drop the CI host can exercise.
- Summary (KR): 게시된 macOS 실험을 실행하여 CI 호스트에서 네이티브 드래그 앤 드롭을 검증할 수 있는 범위를 확인한다.

## 2. Work Plan
- Use report 529 to identify the published workflow revision and look for an existing matching opt-in run before dispatch.
- Inspect the Apple Silicon job log and retained artifacts for desktop, input, capture, WKWebView startup and AppKit pasteboard observations.
- If the host can exercise an authorized native drag session, use the existing validation infrastructure to compare baseline text and mixed file/folder drops with file-only interception.
- Record which observations were demonstrated and the exact prerequisite for any outstanding native comparison.

## 3. Work Summary
- Reused report 529 and found its completed experiment at `6334879b1da402f37387836419aa1cc74f2ae3c6` on published `main`. GitHub returned zero manual Hub workflow runs at that revision before dispatch. Dispatched `hub.yml` once with `macos_drag_probe=true`, waited for the result, and reviewed the job log and retained artifact. The ordinary Hub matrix was skipped.
- In `tools/native-probe/platforms/macos.mjs`, switched the cold Swift owner compilation from the shared 10-second command budget to the existing 60-second startup budget. Owner communication and shutdown still use the original command budget. This is a test-harness change. Production code and the Windows implementation and acceptance records in reports 526 and 527 were preserved.
- Checked the AgentRunnerHub Project policy index. Its information retrieval policy did not apply. The existing `docs/implementation_specs/native_automation.md` description still applies because the timeout change leaves the validation responsibilities, entry point and isolation contract intact.

## 4. Validation Evidence
- **Executed CI.** Run 47764447266, attempt 1, job 146446257620 concluded failure on December 7, 2026 UTC at `6334879b1da402f37387836419aa1cc74f2ae3c6`. The GitHub-hosted image was `macos-15-arm64` version `20261130.0572`, runner `2.338.2`. The host log recorded macOS 15.8.2 build 24H232 and `arm64`. The host preflight and evidence upload steps passed. [Apple Silicon job](https://github.com/vanclass/agent-runner-hub/actions/runs/47764447266/job/146446257620)
- **Retained evidence.** Artifact 16034929734 contains `macos-drag-host.log`, `macos-drag-hub.log`, and `renderer-probe/evidence.json`. The downloaded archive matched GitHub's SHA-256 `2fe8ffbe1fb4638736f0b2c1df5627cbe5dd49cab30f45888e3eeefba60f2ea3`. GitHub lists expiry at 2026-12-14 06:36:59 UTC. [CI artifact](https://github.com/vanclass/agent-runner-hub/actions/runs/47764447266/artifacts/16034929734)
- **Desktop and permissions.** The Swift process matched the console user. An active main display and foreground application were present. Accessibility trust, event posting, event listening and screen-capture preflights all returned `true`. The probe posted zero events, captured no screen, and started no native drag. Actual input delivery and screen capture remain unverified.
- **AppKit pasteboard.** File-URL-only reads returned zero paths for file-URL-shaped plain text and an HTTPS URL. The mixed payload returned all three expected absolute paths in order, including `a file.txt`, a folder, and the Unicode `café.txt` path in the host filesystem's representation. Named pasteboard file-path extraction passed. Native drop delivery and Hub attachment delivery remain unverified.
- **WKWebView startup.** The Hub build and ordinary-graph check finished. The renderer case failed after 10.07 seconds at `prerequisites` with `TimeoutError: The operation was aborted due to timeout`. Its evidence contains no owned Hub PID, no stage snapshots, no driver session and no renderer capture. The error, elapsed time and pre-PID call path point to the Swift owner compile's 10-second abort in `startOwner`. This run provides no observation of WKWebView startup or drop handling.
- **Focused local checks.** `node --check tools/native-probe/platforms/macos.mjs` and all three tests in `tests/native/platforms.test.mjs` passed on Windows. The platform checks cover dispatch, isolated environment, listener ownership and production feature gating. Actual Swift compilation with the revised budget remains pending macOS execution.

## 5. User Verification Message
- Runner-owned publication of a ref containing the task 530 Swift owner budget change is required before the next CI run. Dispatch `hub.yml` on that published ref with `macos_drag_probe=true` and confirm owned PID, window, loopback listener and WKWebView readiness in the retained evidence before drawing a renderer conclusion.
- The published probe has no native drag sender, and the existing focus-required case path is Windows-only. To compare on the hosted Mac, extend the existing macOS validation fixture with bounded native input and capture for fixture-owned windows and publish that experimental source through Runner. Observe a control transfer first to establish actual native drag delivery under the available permissions. Then compare baseline and isolated Wry file-only interception on the same host using a text drag into the Hub composer and a mixed file/folder drag. Record caret insertion, exact native paths, and Hub attachment delivery separately. The baseline conflict and candidate correction remain unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"530","task_workload_id":"3ab1595f8f8740c39496c039d5100474"}
<!-- TASK_END_RUNTIME_METADATA_END -->
