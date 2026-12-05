# IssueRun Candidate Report

## Task Info
- Task Number: 437
- Task Title: Remove the Runner composer file chooser
- Task Title (KR): 러너 입력 영역의 파일 첨부 버튼 제거
- Summary: Removed the file chooser button from the ordinary Runner instruction composer. Files can still enter the pending attachment list through drag and drop.
- Summary (KR): 일반 러너 입력 영역에서 파일 첨부 버튼을 제거했습니다. 파일을 끌어다 놓으면 계속 첨부 대기 목록에 추가됩니다.

## Work
- Plan before implementation. Remove the chooser opt-in at the Runner composer and run focused checks for pending attachment controls, Runner submission, and Single Entry selection ownership.
- Removed the chooser opt-in from `RunnerComposer.tsx`. The shared attachment renderer continues to handle paste, pending items, removal, and previews.
- Extended the existing Runner submission regression to check for the absent button, the pending dropped file, removal of a different attachment, and registration to the exact Runner. Updated the startup regression to stage files with a drop and bind its checks to the mounted PTY.
- Updated the Runner terminal specification to describe the current attachment entry point.

## Validation
- The TypeScript and Vite build passed. Six focused Chromium checks passed, covering the missing chooser, attachment staging and removal, exact Runner submission, startup queuing, and Single Entry ownership. These checks injected Tauri drop events into a fixture.
- A separate Windows Tauri smoke check passed. The physical drag probe reached the isolated Runner composer and checked the missing chooser before handing control to desktop input. The first Hub process exited during the handoff. The restarted probe reached the same composer, but the desktop provider stopped before dispatching the drag after its foreground retry failed. The probe settled and released its resources.

## Review
- The Candidate is ready for independent review of the implementation and simulated regression evidence. Physical Windows file delivery into ordinary Runner submission remains unverified. The remaining check requires an isolated Hub and disposable Explorer file to remain available throughout the same desktop input attempt.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-178","work_group_id":"hub-composer-attachment-control","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
