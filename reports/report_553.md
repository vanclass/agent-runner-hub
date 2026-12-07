# Session Report

## 1. Task Info
- Task Number: 553
- Task Title: Verify corrected macOS Hub text drag
- Task Title (KR): 수정된 macOS Hub 텍스트 드래그 검증
- Summary: Run the published macOS text drag probe and integrate the file-only Wry correction if both Hub surfaces pass.
- Summary (KR): 게시된 macOS 텍스트 드래그 실험을 실행하고 Hub의 두 화면이 통과하면 파일 전용 Wry 수정을 통합한다.

## 2. Work Plan
- Verify the published task 551 revision and check for existing results before dispatching the Apple Silicon workflow. Reuse task 549's native file-drop evidence.
- Evaluate native targeting, trusted drag delivery, insertion, source selection, and Undo/Redo on both surfaces. Evaluate Escape and external preview independently.
- If both surfaces pass, integrate the file-only Wry correction at the macOS dependency boundary and verify the affected builds. Record the verified outcome in the applicable implementation specifications.

## 3. Work Summary
- Confirmed that the published `main` revision `7d2c4a29afc4c2a622169feb948bc4726d61b642` matched this task's base and had no existing opt-in run. Dispatched `hub.yml` once with `macos_drag_probe=true`.
- Updated `native_automation.md` and `runner_terminals.md` with the Single Entry pass and the remaining Runner drag-initiation limit. The checked AgentRunnerHub project policy index had no applicable entry.
- Runner did not pass core acceptance, so the file-only Wry correction remains experimental. The task changed only the two specifications and this report.

## 4. Validation Evidence
- [Actions run 47798957004, attempt 1](https://github.com/vanclass/agent-runner-hub/actions/runs/47798957004/job/146559790120) built the candidate and reached `hub-ready` on macOS 15.8.2 (24H232), arm64, with the Tauri listener and fixture-backed PTY. The [artifact 16049783808](https://github.com/vanclass/agent-runner-hub/actions/runs/47798957004/artifacts/16049783808) retained the source revision, trace, both hover captures, and `core-result.json`. The downloaded ZIP matched GitHub's SHA-256 `e2f3da671d9fd32b8ce21652034b1afe72ebc4af85dc7d504e89498d52bc8319`.
- **Single Entry passed.** The source requested approximately (494.8, 170.5) and received a trusted press at (494, 170). The composer target near (291.5, 544.25) received a trusted plain-text drop at (291, 544) and `insertFromDrop`. The value became `LEFTSpare |RIGHT` while the source selection still held the copied text. Undo restored `LEFT|RIGHT` and Redo restored the insertion.
- **Runner failed at drag initiation.** The probe targeted the xterm highlight near (283.1, 101). `runner-hover.png` shows a native context menu over the selection with “Look Up RunnerDrag.” The trace recorded no trusted pointerdown, dragstart, or drop. The xterm selection expanded, the composer stayed at `LEFT|RIGHT`, and Undo/Redo was skipped because insertion and focus were absent. The trace does not establish what opened the menu. `core-text` returned `passed: false` for the three Runner checks.
- **Escape and external preview.** The separate AppKit gesture recorded trusted composer hover at (291, 544), no drop, and unchanged composer and attachment state. It ended with operation zero after release, with `endedWhileHeld: false`. Escape cancellation while held remains unverified. Both captures cover the owned Hub window and leave external preview unverified.
- **Files and platforms.** [Task 549](report_549.md#4-validation-evidence) supplies the unchanged native mixed-path and attachment-ownership evidence on both surfaces. This run compiled the isolated arm64 candidate and skipped the ordinary matrix. The failed integration gate left production platform builds inapplicable to this attempt.

## 5. User Verification Message
- The Actions artifact shows the native context menu in the Runner hover capture and the passing Single Entry trace. The remaining acceptance observation is a trusted drag initiated from selected xterm text through a composer drop, followed by selection and history checks.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"553","task_workload_id":"b13d9f8f618747cd9ff759cc38e37a81"}
<!-- TASK_END_RUNTIME_METADATA_END -->
