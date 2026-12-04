# Session Report

## 1. Task Info
- Task Number: 427
- Task Title: Align Runner tab unread markers with Work success notifications
- Task Title (KR): Runner 탭의 읽지 않은 표시를 작업 성공 알림과 일치시키기
- Summary: Show unread success from Task Run publication or the existing success evidence for other Run Modes, independently of desktop popup delivery.
- Summary (KR): Task Run 게시 또는 다른 실행 모드의 기존 성공 근거를 바탕으로 데스크톱 팝업 표시 여부와 관계없이 읽지 않은 성공을 표시한다.

## 2. Work Plan
- Consolidate success detection and deduplication in RunnerWork. Record the unread marker before forwarding the event to desktop presentation.
- Keep acknowledgment, other terminal outcomes, activity indicators and sound timing on their existing paths.
- Update affected implementation specifications and exercise the focused notification and Work observation tests.

## 3. Work Summary
- RunnerWork owns the success trigger and unread state. It records unread before forwarding the first authoritative Task Run publication or successful terminal observation for another Run Mode.
- Viewing a tab clears its indicator while keeping success deduplication by Work identity. Unread state is independent of popup availability, preferences, and delivery. Settlement still drives the Work Completed sound.
- Updated the existing specifications in `docs/implementation_specs/runner_terminals.md` and `docs/implementation_specs/hub_preferences.md`. Their index routes remain valid.
- Extended the existing notification and unread tests and adjusted Work fixtures to supply the applicable success evidence. Checked the AgentRunnerHub Project policy index. Its retrieval policy does not apply to this Hub notification change.

## 4. Validation Evidence
- TypeScript `tsc --noEmit` and `git diff --check` passed. Edited tracked files preserved their BOM and line-ending profiles.
- The final focused Chromium run passed all 11 selected cases. It covered visible publication and non-Task Run markers, popup success and simulated send failure, disabled popups, tab acknowledgment, repeated observations and final settlement, settlement sounds, failure and interruption markers, and sidebar activity. Results are under `test-results/web-app/857db5f1-7fa8-4d48-9b36-2f1d633f91c6/`.
- Adjacent failures reproduced on unchanged source in the isolated baseline. Background polling cases did not advance their fixture observations, the promotion UI case lacked its configuration receipt, the sequential composer and terminal cases failed before establishing the expected Work or marker, and the historical admission case accepted a submission the fixture expected it to refuse. The two focused discovery checks now drive the current refresh entry point explicitly and passed on the candidate.
- The browser fixture uses synthetic Runner observations and simulated Windows popup delivery. Actual installed Runner and Windows WebView delivery remain unverified.
- Tool policy rejected cleanup of the isolated baseline directory. It remains in ignored task-local storage at `temp/task-427-baseline/`.

## 5. User Verification Message
- In the verified browser flow, an inactive Runner tab showed its unread dot as soon as Task Run publication arrived. Viewing the tab cleared the dot, and final settlement played the completion sound without bringing it back.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"427","task_workload_id":"4ddcf6a3344a4bbebeb15ee3cf49205f"}
<!-- TASK_END_RUNTIME_METADATA_END -->
