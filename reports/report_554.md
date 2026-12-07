# Session Report

## 1. Task Info
- Task Number: 554
- Task Title: Verify native macOS Runner log text drag
- Task Title (KR): macOS Runner 로그 텍스트 드래그 검증
- Summary: Isolate the remaining Runner text-drag acceptance in the existing Apple Silicon experiment and integrate the file-only Wry correction after acceptance.
- Summary (KR): 기존 Apple Silicon 실험에서 Runner 로그 텍스트 드래그를 검증하고, 통과하면 파일 전용 Wry 수정을 통합한다.

## 2. Work Plan
- Reuse the native file-drop and Single Entry results from reports 549 and 553. Check the previous history-key sequence and keep the corrected coordinate mapping.
- Run only the Runner gesture before posting history keys. Check the trusted unmodified primary press, native drag and exact insertion, source selection, and Undo/Redo. Investigate xterm drag initiation only if the correctly targeted ordinary gesture still fails.
- Integrate the experimental Wry correction only after native Runner acceptance. Preserve upstream licensing, attachment contracts, and Windows dependency isolation. Verify the affected platform builds and track Escape and external preview separately.

## 3. Work Summary
- Changed the existing Apple Silicon Hub fixture to exercise only the Runner drag. It posts unmodified left-button mouse events before any synthetic history keys. The trace records button, pressed-button state, and modifier presence on trusted presses. Core acceptance still checks the source and drop locations, native drag initiation, exact insertion, preserved source selection, and Undo/Redo.
- The report 553 fixture ran Single Entry Undo and Redo first. Both key-down and key-up carried Control, and the subsequent mouse gesture used the combined session event source without setting its flags. This makes carryover a plausible explanation for the native context menu. The historical trace has no Runner press or modifier measurement, so the cause remains unverified.
- Preserved the corrected coordinate conversion and the existing window placement. Updated the existing native automation specification for the Runner-only probe. The AgentRunnerHub project policy index had no applicable trigger.
- Runner acceptance requires a published candidate ref. The production Wry correction remains gated on that result.

## 4. Validation Evidence
- **Focused checks passed.** Both changed JavaScript modules passed `node --check`. A mocked DOM check exercised Runner setup, the expected `LEFTRunnerDrag|RIGHT` value, filtering of untrusted presses, and recording of unmodified and Control-modified trusted presses. Byte comparison confirmed the corrected Swift coordinate conversion was identical to the baseline. `git diff --check` passed.
- **Reused native evidence.** [Report 549](report_549.md#4-validation-evidence) supplies native mixed file and folder delivery and attachment ownership on both surfaces. [Report 553](report_553.md#4-validation-evidence) supplies Single Entry's trusted drop, exact insertion, selection preservation, and Undo/Redo. Both reports and the product code are unchanged.
- **Runner native acceptance is unverified.** The existing `macos-drag` Actions job checks out the dispatch ref on Apple Silicon and accepts no local patch or artifact input. Remote `main` was `4b7c906601b13283e1ea30d6c52e96d7b852ed42` and there was no `scm/554` ref. The local host is Windows. No native run of the changed candidate could be launched within the Runner-owned publication boundary. The trusted press, xterm drag initiation, insertion, selection preservation, and history checks remain pending. No xterm product defect was established. The default macOS and Windows build checks after integration are pending.
- **Escape while held is unverified.** Report 553 recorded trusted hover and no drop, with `endedWhileHeld: false`. The current fixture exercises only the Runner text drag.
- **External preview is unverified.** The retained captures cover the owned Hub window and cannot show the drag preview in an external app.

## 5. User Verification Message
- Once Runner publishes the fixture revision, dispatch the existing opt-in GitHub Actions job on that revision and inspect the Runner trace and `core-result.json`. A passing native result unlocks the file-only Wry integration and the affected platform build checks.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"554","task_workload_id":"6a928226ed444c5aa2263fc9a8adbef3"}
<!-- TASK_END_RUNTIME_METADATA_END -->
