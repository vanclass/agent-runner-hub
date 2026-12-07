# Session Report

## 1. Task Info
- Task Number: 534
- Task Title: Run the corrected macOS native drag comparison
- Task Title (KR): 수정된 macOS 네이티브 드래그 비교 실행
- Summary: Run the published Swift export correction and determine whether the native drag evidence supports production integration.
- Summary (KR): 게시된 Swift 심볼 내보내기 수정본으로 네이티브 드래그를 검증하고 제품 통합 가능 여부를 판단한다.

## 2. Work Plan
- Reuse task 533 and the existing fixture. Verify the published correction and check for an existing matching opt-in run before dispatch.
- Inspect the native build, AppKit transfer, baseline text interception, candidate caret insertion and mixed-path delivery. Evaluate Escape and visual evidence separately.
- If a new blocker occurs, assess its relevance to the drag comparison and use the simplest supported observation path. Record fixture feasibility and the separate Hub and Finder acceptance limits.

## 3. Work Summary
- Reused [task 533](report_533.md) and the existing native drag fixture. Verified that published `main` pointed to `bd8ec8d3fb0dd509ab4d89d157bf753d57499ab0`, which made the existing Swift `@_cdecl` entry point public. GitHub returned zero manual `hub.yml` runs for that SHA. Dispatched `macos_drag_probe=true` once and confirmed the run used that exact revision. The ordinary Hub job was skipped.
- Compared the retained native events directly because the aggregate checks stopped at baseline Escape and candidate caret placement. The existing log and images were sufficient to evaluate the remaining observations independently. The fixture, workflow and production code required no edits for this comparison.

## 4. Validation Evidence
- [Run 47771101638, attempt 1](https://github.com/vanclass/agent-runner-hub/actions/runs/47771101638/job/146467525894) ran on GitHub-hosted `macos-15`, macOS 15.8.2 build 24H232, arm64, with Tauri 2.12.2, tauri-runtime-wry 2.12.5 and Wry 0.57.4. Swift compilation and both Cargo builds succeeded. Both binaries ran through the native sequence. The comparison exited 1 for baseline Escape and candidate text placement.
- Both AppKit controls received `drag café` with a copy operation and the same source and destination sequence number. All four sessions in each mode began from tagged pointer input.
- **Baseline.** Text-only drag produced a Tauri drop with `paths: []`. The textarea stayed at `LR` with caret 0 and zero trusted DOM drops. The mixed drag preserved the original paths and left the textarea unchanged.
- **Candidate.** Text-only drag produced one trusted WKWebView drop and no Tauri drop. The textarea became `drag caféLR` with caret 0. The expected between-letter insertion was `Ldrag caféR` with caret 10. Exact insertion failed at the tested position. The observation leaves the cause of the position mismatch open.
- **Mixed paths.** In both modes the native copy delivered a Tauri drop with the exact ordered absolute paths recorded by that fixture instance for `a file.txt`, `folder` and `café.txt`. The last path used a decomposed accent, with the combining acute accent encoded separately from `e`. The mixed drop changed neither the textarea state nor its trusted drop count in either mode.
- **Escape.** Both modes recorded `ESCAPE_BEFORE_RELEASE false`. Both ended with operation 0 and no additional Tauri drop or textarea change. The fixture can move back to the source before releasing, so the final state leaves cancellation by Escape while held unverified.
- **Visual evidence.** Both destination-window images were captured before release. Both show the pointer with a green plus badge near the letters. Only the candidate shows a blue insertion indicator, before `L`, consistent with its recorded insertion. The scoped images leave the full compositor drag image and Finder feedback unverified.
- Inspected the comparison log and both PNGs from [artifact 16039065825](https://github.com/vanclass/agent-runner-hub/actions/runs/47771101638/artifacts/16039065825). The archive matched GitHub's SHA-256 `163771fd977f2f949b10fb12487d09d21c75b8e92d8f83dc9e89182910419f0f`. The comparison log SHA-256 was `8f8462a9fce7e6c2646523be006cb817cb8d1226032f5cbc0ea875c8dd1325f2`.

## 5. User Verification Message
- **Production integration is ineligible on this evidence.** The fixture demonstrated coexistence of trusted native text insertion and original mixed file/folder delivery. Exact insertion at the intended position failed, and Escape cancellation before release remains unverified.
- Full acceptance still requires observing insertion at the intended position in the Hub composer, Escape during the held drag and a real Finder-to-Hub drop through the existing attachment route. The isolated fixture established none of those product-level outcomes.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"534","task_workload_id":"83da63f40f9c42e0ab59032533ec5125"}
<!-- TASK_END_RUNTIME_METADATA_END -->
