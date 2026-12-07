# Session Report

## 1. Task Info
- Task Number: 559
- Task Title: Compare macOS Runner text drag sources
- Task Title (KR): macOS Runner 텍스트 드래그 소스 비교
- Summary: Replace the failed source-retention probe with a bounded native comparison and gate any production correction on Runner drag acceptance.
- Summary (KR): 실패한 소스 유지 실험을 네이티브 비교 실험으로 교체하고 Runner 드래그 검증을 통과한 경우에만 제품에 반영한다.

## 2. Work Plan
- Reuse report 558 and the unaffected Single Entry, file-drop, and Windows graph evidence. Remove the staged source-retention transform.
- Use the existing Apple Silicon CI fixture to compare ordinary HTML and xterm sources with and without custom drag images. Use a browser text selection as an input-path control and record observed delivery separately from posted input.
- Require held composer hover, trusted drop, exact insertion, preserved selection, Undo/Redo, and a readable preview before production integration. Check affected platform builds only after integration and track Escape, external preview, and Finder separately.

## 3. Work Summary
- Removed the source-retention transform from the staged Vite build. The Runner cases use the shared drag handler and its ordinary cleanup. The default-image Runner case suppresses the custom image call inside the fixture.
- Consolidated five cases into one opt-in Apple Silicon run. A browser text selection controls for the native path. HTML draggable and xterm sources each run with the browser-default and a custom canvas image. All cases target the same live Runner composer.
- Added separate records for input posting, tagged events observed by an AppKit local monitor, Wry's staged non-file forwarding, and trusted renderer events. The artifact keeps per-case results and hover captures when available. Text acceptance requires trusted hover before release, drop and exact insertion, applicable selection preservation, and Undo/Redo.
- Updated [Native Tauri automation](../docs/implementation_specs/native_automation.md) to describe the comparison and its evidence boundary. The AgentRunnerHub project policy index had no applicable leaf. Production integration and affected platform builds remain gated on native acceptance and a readable preview.

## 4. Validation Evidence
- **Local checks passed.** The staged Hub TypeScript and Vite build completed on Windows and packaged the comparison observer. JavaScript syntax, fixture case wiring, staged Wry trace anchors, and diff checks passed. Two focused Chromium drag regressions passed for the Hub DOM selection and Runner xterm selection. These checks exercise frontend behavior and staging.
- **Apple Silicon execution is pending Runner publication.** GitHub reported `main` at `acafd07223a2e97d1a0e91c4535bf3fb438b51a6`, with no published `scm/559` ref. The existing workflow checks out a published ref. The Windows task host cannot execute the AppKit fixture.
- **Last native Runner observation.** [Report 558](report_558.md#4-validation-evidence) recorded trusted `dragstart` carrying `RunnerDrag`, followed 10 ms later by `dragend` at the first movement point. Mouse-up was posted 2,690 ms after `dragend`. Composer hover, drop, insertion, and history were unobserved. That run preserved the xterm selection and cleaned up the temporary draggable state. An input posting record leaves AppKit delivery unverified, and an AppKit local monitor can miss events consumed inside drag tracking.
- **Reused evidence.** Report 553 supplies Single Entry native insertion and Undo/Redo. Report 549 supplies mixed-path file delivery and attachment ownership. Reports 538 and 558 supply upstream license and Windows versus staged macOS Wry dependency evidence. These checks were not repeated.
- **Escape while held** remains unverified. The comparison excludes the separate cancellation gesture.
- **External preview** remains unverified. An owned-window capture cannot establish the preview in another app.
- **Finder ingress** remains unverified. The retained native file evidence uses an AppKit fixture.

## 5. User Verification Message
- The replacement comparison is ready for the existing `hub.yml` workflow with `macos_drag_probe=true` after Runner publishes this revision. Native Runner acceptance, the cause of early termination, and production preview readability remain unverified. Review the exact-revision per-case trace before selecting any production correction.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"559","task_workload_id":"1873ceb8e0ae4157b18dad37815188f6"}
<!-- TASK_END_RUNTIME_METADATA_END -->
