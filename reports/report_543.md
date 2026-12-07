# Session Report

## 1. Task Info
- Task Number: 543
- Task Title: Verify native macOS drag in the published Hub
- Task Title (KR): 게시된 Hub에서 macOS 네이티브 드래그 검증
- Summary: Run the published actual-Hub experiment and integrate the macOS Wry correction if native text insertion and attachment delivery both pass.
- Summary (KR): 게시된 실제 Hub 실험을 실행하고 텍스트 삽입과 첨부 전달이 모두 검증되면 macOS Wry 수정을 통합한다.

## 2. Work Plan
- Reuse reports 534, 538, and 540. Identify the published experiment revision and look for a matching opt-in run before dispatch.
- Review actual Hub evidence for trusted drops, geometry, source selection, Undo/Redo, and exact mixed path ownership on both surfaces. Assess Escape, external preview, and Finder independently.
- If core coexistence passes, integrate the demonstrated dependency correction and verify the macOS build and Windows isolation. Update the affected specifications with the outcome and any remaining acceptance gaps.

## 3. Work Summary
- Reused [534](report_534.md) for standalone native drag evidence, [538](report_538.md) for the staged dependency and targeting investigation, and [540](report_540.md) for the actual-Hub workflow. Verified that published `main` contained the experiment at `0c8e65c46abe61a0640a59946c29350a2de562c1`. GitHub returned zero manual Hub workflow runs for that SHA. Dispatched `macos_drag_probe=true` once and confirmed the run used that revision.
- The Apple Silicon candidate built and entered the native driver, which timed out at `ready()` before it activated the owned windows or posted input. Core coexistence remains unverified and the correction is ineligible for production integration. Production dependencies, licensing, and shared attachment code received no edits.
- Updated [native automation](../docs/implementation_specs/native_automation.md#platform-and-follow-up-boundaries) and [Runner terminals](../docs/implementation_specs/runner_terminals.md#drag-copy-selected-log-text) with the candidate's observed startup boundary and current integration status.

## 4. Validation Evidence
- [Actions run 47779330129, attempt 1](https://github.com/vanclass/agent-runner-hub/actions/runs/47779330129/job/146494194553) ran on macOS 15.8.2 (24H232), arm64. The staged Hub compiled with the Swift driver, Tauri 2.12.2, tauri-runtime-wry 2.12.5, and the patched Wry 0.57.4 path dependency. The ordinary Darwin and Windows graphs both resolved registry Wry 0.57.4.
- [Artifact 16041991879](https://github.com/vanclass/agent-runner-hub/actions/runs/47779330129/artifacts/16041991879) matched GitHub's ZIP SHA-256 `2b6ca62537608229cdd3b12c6636259e119a9b01c61191ddfee7e838495cc8c6`. It contained only `macos-hub-drag.log`, SHA-256 `97bbadb7dc301a9098b69260e4da3c5f7ee0436befa30ee5e50f2b74c87b2409`. The log recorded `hub-blocked` with `timed out observing ready()` and an empty assertion-failure list. No `core-result.json` or hover captures were emitted.
- **Startup.** The timeout occurred before `hub-ready`. The poll combines observer loading, the Tauri listener, Runner Add availability, the mounted session and writable composer, and rendered fixture log output. The trace does not identify the first unmet readiness condition. It did not reach the native input permission check.
- **Trusted text drop and intended insertion.** Unverified on both Single Entry and Runner. There were no trusted drag/drop events, native-to-client coordinates, textarea geometry, hover indicator, or resulting draft to compare on either surface.
- **Selection preservation and Undo/Redo.** Independently unverified on both surfaces. The driver never reached the selection or history observations.
- **Original mixed file/folder paths and attachment ownership.** Independently unverified on both surfaces, including after tab navigation. The driver never exercised the AppKit file source or the Hub attachment router.
- **Separate native observations.** Escape while held, external-app transfer and preview, actual Finder ingress, and installed-Runner behavior remain unverified. The opt-in build uses fixture Runner transport and would supply mixed paths from the owned AppKit source.
- **Windows regression.** The [ordinary Windows x64 native integration job](https://github.com/vanclass/agent-runner-hub/actions/runs/47778053555/job/146489973847) passed on the same published revision. Seven focused Chromium cases on Windows passed for both log sources, selection, insertion and edit history, attachment routing, tab ownership, deduplication, and Video Editor priority. These use fixture ingress. The ordinary CI macOS arm64 and Intel lanes also passed. That matrix used registry Wry, and the patched candidate has Apple Silicon build evidence only. An integrated production macOS build was inapplicable because the gate never opened.

## 5. User Verification Message
- Before another native run, identify the first unmet `ready()` condition in the actual staged Hub. Obtain gesture evidence for both composers before promoting the candidate. Keep installed-Runner, Finder, Escape, and external preview observations independent of core coexistence.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"543","task_workload_id":"bac156a9a84d44d6a87f8bedcff5a89b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
