# Session Report

## 1. Task Info
- Task Number: 547
- Task Title: Correct native pointer targeting in the macOS Hub drag experiment
- Task Title (KR): macOS Hub 드래그 실험의 네이티브 포인터 좌표 수정
- Summary: Remove the coordinate alignment restriction and use the existing native acceptance experiment to evaluate both Hub log surfaces.
- Summary (KR): 좌표 일치 제한을 제거하고 기존 네이티브 실험으로 Hub의 두 로그 화면을 검증한다.

## 2. Work Plan
- Reuse report 546 for the Apple Silicon build, readiness and standalone transfer evidence. Trace the renderer viewport and AppKit screen-coordinate conversion in the existing driver.
- Map visible CSS coordinates into the native WKWebView geometry. Record both sets of dimensions and trusted renderer input while retaining the owned-window checks.
- Use the Runner-published correction in the opt-in Apple Silicon workflow. Check text placement, selection, Undo/Redo, mixed original paths and attachment ownership on both surfaces. Evaluate Escape and external preview independently.
- Integrate the minimal macOS Wry correction only if core acceptance succeeds. Preserve the Windows implementation and dependency boundary.

## 3. Work Summary
- Replaced the 1× scale and two-unit dimension checks in `tests/native/macos_drag_fixture/HubDrag.swift`. The fixture subtracts the visual viewport origin, maps CSS coordinates into the current WKWebView bounds in AppKit points, and uses the existing conversion to Quartz screen coordinates. It retains the viewport containment and owned-window input checks.
- The trace records visual and layout viewport sizes, visual offsets and scale, device pixel ratio, native bounds and visible size, page zoom, backing scale, and the resulting screen endpoints. The renderer records trusted pointer presses alongside its existing drag and drop trace. The core assertions still check the native drop coordinates, text, selection, edit history and attachments.
- The scope is the existing macOS experiment. Production Wry, the Windows bridge, dependency resolution and the shared attachment path received no edits. No specification impact. The routes in `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md` and the limits documented in `native_automation.md` and `runner_terminals.md` still apply. The AgentRunnerHub Project policy index had no matching leaf.

## 4. Validation Evidence
- [Report 546](report_546.md#4-validation-evidence) established that the staged candidate built and reached Hub readiness on Apple Silicon. Single Entry measured a layout viewport of 883 × 637 at visual scale 1. The previous driver stopped before posting input and did not log native bounds, so the size or cause of the mismatch remains unknown. The standalone AppKit transfer and ordinary Windows dependency evidence retain their original scope.
- Local checks passed for JavaScript syntax, the renderer viewport payload with unequal layout and visual dimensions and nonzero visual offsets, the trusted pointer trace and exclusion of untrusted presses, and Git whitespace. The renderer check used stubbed observations on Windows.
- The existing GitHub opt-in workflow requires a published ref. The remote main ref still identified the starting revision `d0b5db45a6aff32f0e0df728ebbc1f2b0e36c5` and the task branch had no remote ref. TaskRun owns publication after this Turn, and the fixture admits native input only in the opt-in Apple Silicon job. There was no corrected revision to dispatch or run artifact to inspect during this Turn.
- Native acceptance remains pending for both log surfaces. Required observations are the trusted target coordinates and insertion position, source selection after the drag, Undo/Redo, exact mixed file and folder paths, and attachment owners after navigation. Escape still requires cancellation before release. External preview requires a separate external-app observation because the existing captures are scoped to the Hub window. The production integration condition is unmet.

## 5. User Verification Message
- Once Runner publishes the correction, the existing `hub.yml` workflow with `macos_drag_probe=true` can exercise that revision. Its artifact contains the native and DOM geometry and the trusted renderer trace. Use the core result to decide whether to integrate the Wry correction, and evaluate Escape and external preview independently.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"547","task_workload_id":"beeb04f43c614a9080d4729f37b30073"}
<!-- TASK_END_RUNTIME_METADATA_END -->
