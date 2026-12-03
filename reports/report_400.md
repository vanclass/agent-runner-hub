# Session Report

## 1. Task Info
- Task Number: 400
- Task Title: Preserve submitted composer text in Undo and Redo
- Task Title (KR): 제출한 지시문의 실행 취소 및 다시 실행 기록 유지
- Summary: Keep submitted instructions recoverable in both composers, settle attachments separately, and forward complete explicit TaskRun Targets to Runner.
- Summary (KR): 두 입력창에서 제출한 지시문을 복구할 수 있도록 기록을 유지하고, 첨부 처리를 분리하며, 완전한 TaskRun 대상 정보를 Runner에 전달한다.

## 2. Work Plan
- Trace draft history, submission settlement, attachment ownership, and TaskRun Target preparation in both composers.
- Record the submitted text to empty transition and preserve explicit recovery through history and the failed-draft action.
- Update the Runner terminal specification and verify both composers with the build and focused Playwright checks.

## 3. Work Summary
- RunnerSession and SingleEntry record the exact draft-to-empty transition in their existing InstructionHistory before dispatch. The editable draft stays with its composer owner. The submission receipt and captured reference selection stay with their existing settlement owners.
- Failure settlement leaves text alone. Safe selections return to their origin, and destination-bound references remain on their Runner. Manual failed-draft restoration records an edit and requires an empty composer. Existing promotion and disposal boundaries still reset history.
- Complete explicit TaskRun Target blocks already passed unchanged through prepareTaskRunInstruction. Both composer paths now have regression coverage for forwarding a mismatching Target, displaying Runner's rejection code and recovering the exact text with Undo.
- Updated the existing Runner terminal specification and focused browser scenarios. Browser fixtures that assumed a fixed PTY now resolve the actual submitted-to tab in the affected cases. The AgentRunnerHub project policy index and Runner request-path policy were consulted.

## 4. Validation Evidence
- `npm run build` passed. Vite reported its chunk-size warning.
- The final composer-focused Chromium batch passed all 29 cases through `tests/e2e/runners.spec.mjs`. It covered exact Undo/Redo, IME and tab-local history, successful and failed settlement, late rejection with a newer draft, manual attachment recovery, unchanged forwarding of mismatching explicit Targets, and the unresolved-Target diagnostic. The retained test artifact is `test-results/web-app/6911e4c4-a222-49ad-86ee-b53b1819eae1`.
- Focused Chromium regressions through `tests/e2e/runners.spec.mjs` passed for active follow-up delivery, IssueRun attachment settlement, inventory review, late registration, Brief rejection, unsent commands, and Single Entry configuration and reference safeguards. Early fixture failures exposed hard-coded native session IDs and setup operations counted as submission effects. The affected scenarios were corrected and rerun.
- Reviewed the specification against the changed submission and settlement paths and checked for whitespace and encoding drift. Browser checks use the fixture native bridge.

## 5. User Verification Message
- Submit from either composer, then press Ctrl+Z to recover the instruction exactly and Ctrl+Y to clear it again. Restore failed draft is available for retained submissions and can be used once the composer text and attachment selection are empty.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"400","task_workload_id":"86103a43d7eb4578b1deb52ff07a242b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
