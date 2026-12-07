# Session Report

## 1. Task Info
- Task Number: 546
- Task Title: Run the corrected macOS Hub drag acceptance experiment
- Task Title (KR): 수정된 macOS Hub 드래그 검증 실험 실행
- Summary: Exercise the published startup correction and integrate the Wry change if native text insertion and file attachment coexist on both Hub surfaces.
- Summary (KR): 게시된 시작 과정의 수정을 검증하고 Hub의 두 화면에서 네이티브 텍스트 삽입과 파일 첨부가 함께 동작하면 Wry 변경을 통합한다.

## 2. Work Plan
- Reuse report 544 and the applicable earlier native evidence. Match the published correction to any existing opt-in run before dispatching.
- Inspect readiness, native gesture logs and the core result. Evaluate placement, selection, Undo/Redo, file delivery and attachment ownership independently, with separate findings for Escape and external preview.
- If a fixture stage blocks observation, assess existing supported paths for the remaining claims. If core acceptance passes, integrate the smallest maintainable macOS Wry dependency change and verify the macOS build and Windows boundary.
- Record the verified results and remaining limits in the affected implementation specifications.

## 3. Work Summary
- Confirmed that published `main` included the [task 544 startup correction](report_544.md). GitHub returned no manual Hub runs for revision `6b431d8299aeff731a544038c922d637c4c5bcf2`. Dispatched `hub.yml` once with `macos_drag_probe=true` and confirmed the matching revision and opt-in job.
- The corrected candidate reached Hub readiness. Its driver stopped at the WKWebView-to-DOM coordinate alignment check before posting the first drag. The core acceptance gate stayed closed, so the Wry candidate remains experimental and the production dependency, Windows bridge and shared attachment owners received no changes.
- Updated the existing [native automation specification](../docs/implementation_specs/native_automation.md#platform-and-follow-up-boundaries) and [Runner terminal specification](../docs/implementation_specs/runner_terminals.md#drag-copy-selected-log-text) through the Project specification index. They describe the verified readiness milestone and the remaining native observation boundary. The AgentRunnerHub Project policy index had no applicable leaf.

## 4. Validation Evidence
- [CI run 47784926183, attempt 1](https://github.com/vanclass/agent-runner-hub/actions/runs/47784926183/job/146512657809) built the staged Hub and Swift driver on macOS 15.8.2 (24H232), arm64. The ordinary Apple Silicon and Windows x64 dependency graphs resolved registry Wry 0.57.4. The staged Apple Silicon graph used the patched path copy. The ordinary matrix was skipped by the opt-in run, and there was no integrated production build to validate.
- [Artifact 16044785613](https://github.com/vanclass/agent-runner-hub/actions/runs/47784926183/artifacts/16044785613) matched GitHub's ZIP SHA-256 `411323a6b7ee606045b3ea9ab50092a156df066304b7c41f837ca756128cb4a7`. It contained only `macos-hub-drag.log` (SHA-256 `58cf06a8acbd28dda79e64646849722001b1acab61aa0b1e78eecc3b89f70986`). There was no `core-result.json` or hover capture.
- **Readiness and input.** The actual Hub logged `hub-ready` with the real Tauri listener registered and a fixture-backed mounted PTY. Single Entry reported a live textarea, selected Hub log text, and a scale-1, 883 × 637 DOM viewport. The driver emitted `WKWebView and DOM viewport geometry do not align` from `clientPoint` before any `pointer-geometry` record. The native bounds were not logged. This establishes a fixture targeting failure before gesture delivery, with no observed caret defect.
- **Text insertion and editing.** Intended placement, source selection preservation after dragging, and Undo/Redo remain unverified on Single Entry and Runner. The reported Single Entry selection and expected text are pre-gesture observations.
- **File delivery and ownership.** The run never reached the mixed AppKit drag. Exact original paths, including the folder and Unicode filename, remain unverified on both surfaces. Correct attachment ownership and retention after navigation also remain unverified independently of file delivery.
- **Separate observations.** Escape while held, external-app preview, Finder ingress, and installed-Runner behavior remain unverified. The job's Runner transport was a fixture.
- Reused [report 544](report_544.md#4-validation-evidence) for the startup correction and renderer regression checks, [report 543](report_543.md#4-validation-evidence) for the earlier Apple Silicon build and ordinary Windows native job, [report 538](report_538.md#4-validation-evidence) for dependency and license checks, and [report 534](report_534.md#4-validation-evidence) for standalone AppKit transfer. Those earlier observations retain their original scope.
- Assessed direct targeting by native input in a displayed, owned candidate Hub. It can bypass this fixture mapping on an interactive Mac. The current task host is Windows, the published Apple Silicon job uses the failing mapping, and the regular native probe's DOM drag supplies synthetic events. No available alternate path could establish the required native results in this execution.
- Git whitespace, specification index routes, and UTF-8/LF preservation checks passed for the two specification edits.

## 5. User Verification Message
- The corrected run is available in the linked Actions artifact. Production integration still requires an observed native drag on each composer and exact mixed-path attachment delivery to each owner. Directly targeting visible controls in an owned candidate Hub on an interactive Mac avoids the fixture's coordinate conversion. Verify Escape and external preview independently.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"546","task_workload_id":"2e1f2500e2344fec8faab6c8847690a8"}
<!-- TASK_END_RUNTIME_METADATA_END -->
