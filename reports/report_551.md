# Session Report

## 1. Task Info
- Task Number: 551
- Task Title: Correct native macOS Hub text drag targeting
- Task Title (KR): macOS Hub 네이티브 텍스트 드래그 좌표 수정
- Summary: Correct the macOS drag experiment and verify text insertion on both Hub log surfaces before integrating the file-only Wry patch.
- Summary (KR): macOS 드래그 실험의 좌표를 수정하고 두 Hub 로그 화면의 텍스트 삽입을 검증한 뒤 파일 전용 Wry 패치를 통합한다.

## 2. Work Plan
- Reuse report 549 for trusted pointer diagnostics, exact mixed paths, and separate attachment ownership. Derive the renderer origin from the native content layout and convert its client coordinates through the existing AppKit screen conversion.
- Exercise both log surfaces in the existing text drag experiment. Check trusted targeting and delivery, insertion position, source selection, and Undo/Redo. Record Escape and external preview separately.
- Integrate the file-only Wry change after both text surfaces pass. Preserve upstream licensing, shared drag ownership, and Windows dependency isolation, then verify the affected platform builds.

## 3. Work Summary
- In `HubDrag.swift`, convert the window's AppKit content layout rectangle to WKWebView coordinates and intersect it with the visible view. Use the resulting top edge and the renderer's zoom to convert client coordinates to native points. The mapping uses measured geometry for both inputs and does not encode the offset from report 549.
- The Hub experiment now records a separate trusted source press result on each surface. It retains the trusted text drag and composer drop assertions, exact insertion and source selection assertions, and Undo/Redo. The core artifact reports text acceptance for Single Entry and Runner, with Escape and external preview recorded separately.
- Reused [report 549](report_549.md#4-validation-evidence) for the exact ordered file and folder paths, unchanged composer text on mixed drops, and attachment ownership through navigation. The text experiment no longer sends those successful file gestures. The Wry candidate patch, Cargo dependency files, shared drag code, and Windows file-drop bridge received no edits.
- Updated the macOS experiment section in `docs/implementation_specs/native_automation.md` to describe current targeting and route readers to the retained file-drop evidence. The AgentRunnerHub project policy index was checked. Its information retrieval policy did not apply.

## 4. Validation Evidence
- JavaScript syntax checks passed for `run-hub.mjs` and `hub-observations.mjs`. The Windows invocation exited at the expected Apple Silicon Actions guard before staging or posting input. `git diff --check` passed. The changed source and specification retained LF and UTF-8 without a BOM.
- Report 549 observed trusted source presses roughly 22 and 24 CSS pixels above their respective targets with the previous proportional mapping. It verified native mixed drops and attachment ownership on both surfaces. That evidence applies to the unchanged Wry candidate and Hub file-drop path.
- Current-source native targeting, trusted text drag and drop, insertion at the intended position, source selection, and Undo/Redo remain unverified on both surfaces. This worktree is on Windows and the opted-in Apple Silicon job checks out a published ref. The candidate exists only as worktree changes, so that job could not exercise it during this Task turn.
- Escape remains unverified before release. Report 549 observed a trusted hover and no drop, but the operation did not end while held. External preview needs an observation outside the owned Hub window. Finder ingress and installed-Runner behavior also remain unverified.
- The native text result still gates production integration. Platform builds of the integrated change were therefore unavailable.

## 5. User Verification Message
- After Runner publishes the experiment, the existing `hub.yml` job with `macos_drag_probe=true` can run against that revision. Use the trusted press coordinates and `core-text` result to review both surfaces before deciding on the production Wry integration.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"551","task_workload_id":"8afad05b559e4b61a69c0a748a77ccdf"}
<!-- TASK_END_RUNTIME_METADATA_END -->
