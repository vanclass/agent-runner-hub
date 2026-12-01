# Session Report

## 1. Task Info
- Task Number: 362
- Task Title: Match Runner tab close labels to removal risk
- Task Title (KR): 러너 탭 닫기 버튼에 작업 상태 반영
- Summary: Use the existing removal risk to select the destructive action in English and Korean.
- Summary (KR): 기존 제거 위험 상태에 따라 한국어와 영어 닫기 버튼 문구를 표시합니다.

## 2. Work Plan
- Bind the confirmation label and consequence to the same removal risk.
- Update the existing browser tests for both languages and run the focused removal cases.
- Update and run the nonactivating Windows presentation case if its prerequisites are available.

## 3. Work Summary
- The Runner tab removal dialog uses one risk value to select both the consequence and the destructive action. English and Korean catalogs cover settled, active, and unknown states.
- Added exact label and focus checks to the browser removal coverage. Updated callers that confirm as part of another test to use the existing destructive button selector.
- Added an active English label assertion to the existing nonactivating Windows presentation case.
- Specification decision is no specification impact. The existing tab-closing description in `docs/implementation_specs/runner_terminals.md` and its index still describe the dialog and verification owners accurately. The wording is owned by `src/hub/RunnerTabRemoval.tsx`, the locale catalogs, and the affected browser and native tests.

## 4. Validation Evidence
- Focused Chromium removal run passed all 21 cases on the final dialog code. Coverage includes all six risk and language pairs, forced confirmation, Escape, initial and restored focus, cancellation, and successful removal. An earlier run overlapped a Vite reload during an edit and was replaced by the clean run.
- Eleven additional Chromium cases using the updated selectors passed. Two other cases timed out before opening the dialog, including on a serial retry. The tab replacement case waited for a configuration receipt, and the two-terminal case waited for a foreground observation.
- The catalog check reported three pre-existing unused keys. An in-memory check of the HEAD catalogs and sources produced the same diagnostics. UTF-8 and LF verification and `git diff --check` passed.
- The exact nonactivating Windows `runner-removal-presentation` case passed with the isolated IssueRun producer. It verified “Stop work and close tab”, the unresolved-work warning, initial focus on “Keep tab open”, and the existing dialog geometry. Evidence is under `temp/native-probe/d0a682c2-0564-4bdc-9de3-fdfa0caa0851`.

## 5. User Verification Message
- The focused browser tests cover the label, focus, and removal behavior in both supported languages.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"362","task_workload_id":"831093bb85ce4de98502cfdc4ab0a23a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
