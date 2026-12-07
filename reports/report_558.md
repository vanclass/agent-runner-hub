# Session Report

## 1. Task Info
- Task Number: 558
- Task Title: Verify macOS Runner drag-source retention
- Task Title (KR): macOS Runner 드래그 소스 유지 검증
- Summary: Evaluate the published Runner drag experiment and integrate the shared lifecycle and file-only macOS Wry changes if native acceptance passes.
- Summary (KR): 게시된 Runner 드래그 실험을 평가하고 네이티브 검증을 통과하면 공용 수명 주기와 macOS Wry 파일 전용 수정을 통합한다.

## 2. Work Plan
- Match the published task 557 revision to an existing native CI result or dispatch its opt-in workflow once.
- Compare the native release and trusted renderer events with report 555. Check composer delivery, exact insertion, source selection, Undo/Redo, and temporary draggable cleanup.
- Gate production integration and affected platform builds on native Runner acceptance. Reuse Single Entry and file-drop evidence and record Escape, external preview, and Finder limitations separately.

## 3. Work Summary
- Matched published `main` to [task 557](report_557.md) at `287a58f5bfc4fa5fd9e06a564c7f3d752ede9984`. GitHub listed zero workflow dispatches for the exact revision, so the published `hub.yml` probe was dispatched once with `macos_drag_probe=true`.
- Compared the native drag lifetime and renderer state with [report 555](report_555.md#4-validation-evidence). Retaining the temporary source did not resolve the early termination. The experiment leaves the failure between trusted drag initiation and trusted composer hover, before composer drop handling could be evaluated.
- Updated [Native Tauri automation](../docs/implementation_specs/native_automation.md#platform-and-follow-up-boundaries) and [Drag-copy selected log text](../docs/implementation_specs/runner_terminals.md#drag-copy-selected-log-text) with the observed boundary. The AgentRunnerHub project policy index had no applicable leaf.
- The failed native acceptance keeps both production integrations gated. The shared drag and attachment code, experimental Vite transform, isolated Wry patch and Windows dependency wiring remain as published in task 557.

## 4. Validation Evidence
- [CI run 47816223464, attempt 1](https://github.com/vanclass/agent-runner-hub/actions/runs/47816223464/job/146618987998) built the isolated Hub candidate and reached `hub-ready` on Apple Silicon, macOS 15.8.2 (24H232). The trace records the exact published revision and the Vite source-retention transform. The [artifact](https://github.com/vanclass/agent-runner-hub/actions/runs/47816223464/artifacts/16056339760) contains the log, core result JSON, and hover capture. Its downloaded ZIP matched the provider SHA-256 `40c8944b2106f97f3b7e7e1e281fad1ad16f1a6c724539fcf08e9be074807c9a`.
- **Lifetime failed.** The trusted unmodified primary press reached the existing selection. The trusted `dragstart` carried `RunnerDrag` as `text/plain` with `sourceArmed: true`. Trusted `dragend` followed 10 ms later at the first movement point, `(283, 89)`, with `dropEffect: none`. The fixture reported a complete posted path and mouse-up 2,690 ms after `dragend`. This reproduces report 555's early end with source retention in effect. The posted path leaves actual AppKit delivery unverified.
- **Composer delivery and insertion failed.** The trace contains zero trusted composer hover, drop, or editing events and zero native file drops. The composer stayed at `LEFT|RIGHT` instead of `LEFTRunnerDrag|RIGHT` and lacked focus. The probe skipped the Undo/Redo shortcuts because the expected insertion and focus were absent.
- **Selection and cleanup passed for the rejected attempt.** The original `RunnerDrag` selection remained intact, and the temporary draggable state cleared after the early `dragend`. Preservation through a successful Runner drop and cleanup after an accepted drop remain unverified.
- **Reused evidence.** [Report 553](report_553.md#4-validation-evidence) supplies Single Entry's native insertion and edit history. [Report 549](report_549.md#4-validation-evidence) supplies mixed-path delivery and attachment ownership. [Report 538](report_538.md#4-validation-evidence) supplies upstream license preservation for the isolated patch. The opt-in build resolved registry Wry for the ordinary Windows graph and path-patched Wry for the isolated macOS build. Post-integration regressions and platform builds did not apply because the production gate stayed closed.
- **Escape while held** remains unverified because this Runner-only probe excludes the separate cancellation gesture.
- **External preview** remains unverified because the capture covers the owned Hub window.
- **Finder ingress** remains unverified because the reused native file evidence comes from an AppKit fixture.

## 5. User Verification Message
- The published source-retention experiment ran on Apple Silicon and reproduced termination at the first movement point, before mouse release or composer delivery. It preserved the original selection and cleared the temporary draggable state. Runner text insertion and edit history remain unverified. The production integration gate remains closed.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"558","task_workload_id":"54b8f0bbc79a4c209ebff6989f098db9"}
<!-- TASK_END_RUNTIME_METADATA_END -->
