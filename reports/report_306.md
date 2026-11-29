# Session Report

## 1. Task Info
- Task Number: 306
- Task Title: Stabilize IssueRun sidebar status during observation synchronization
- Task Title (KR): 관측 동기화 중 IssueRun 사이드바 상태 안정화
- Summary: Preserve the last confirmed IssueRun sidebar status while a newer Work revision awaits its matching observation.
- Summary (KR): 새 Work 리비전에 해당하는 관측을 기다리는 동안 마지막으로 확인된 IssueRun 사이드바 상태를 유지합니다.

## 2. Work Plan
- Trace the sidebar projection and its Work and observation revision checks. Distinguish same-IssueRun revision lag from invalid or authoritative unknown observations and preserve one confirmed display value during that lag.
- Verify revision ordering, authoritative status transitions, and failure precedence with focused tests. Use a bounded native probe with the configured Runner where prerequisites permit.

## 3. Work Summary
- The sidebar distinguishes a newer Work revision for the same IssueRun from invalid, missing, or explicitly unknown evidence. During that revision gap, `RunnerSession` retains one confirmed display value scoped to that IssueRun. Process attention, disconnection, exit, and authoritative observations still determine their respective statuses.
- The sidebar projection now supplies both the marker and the response-required label. The retained value is private to that projection. Work admission, command execution, and notification freshness still use Runner evidence.
- Updated the browser fixture to deliver Work and observation events explicitly. Updated the existing [Tab status and closing](../docs/implementation_specs/runner_terminals.md#tab-status-and-closing) specification because it previously classified any newer Work revision as Unknown.

## 4. Validation Evidence
- Six focused Chromium checks passed. The fixture delivered Work revisions before their matching observations and observed Running stay Running, Attention retain its response-required label, and a terminal Work event retain Running until verified Idle arrived. It also observed authoritative Unknown, an invalid observation pair, a missing observation, disconnection, and process failure.
- The notification event regression passed in the same run. The Work safety assertions continued to distinguish presentation from admission. `tsc --noEmit` and `git diff --check` passed.
- The configured Windows Runner passed the Discussion admission probe and a follow-up with a read-only sidebar trace on the final build. The follow-up authenticated, accepted Work, recorded a canonical start, and released the owned process and profile. Its 17 samples covered verified Idle, genuine Unknown, and Work revisions ahead of the observation. None captured a confirmed Running Interpreter or a response-required marker. Native retention across a live Running revision gap remains unverified. Evidence is in `temp/native-probe/2b997795-1294-40ee-97d0-4ba572af590b/installed-issue-sidebar-306/evidence.json`.
- The isolated Windows case initially exited before observation because its pinned producer lacks the current Hub launch flag. A temporary compatibility adjustment verified the rendered Idle marker, but the case timed out waiting for a live Interpreter while the observation remained at serial 1. That fixture's active-state check is unverified. The adjustment was used only for diagnosis and was removed. Evidence is in `temp/native-probe/92385dca-c86e-4851-ba79-1d8c115ae8f6/issue-sidebar-lifecycle/evidence.json`.

## 5. User Verification Message
- During an active IssueRun, watch the sidebar as Work advances. The marker and label should hold the last confirmed status while the matching observation is pending, then show the authoritative Running, Idle, or response-required state when it arrives.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"306","task_workload_id":"81d1ff5670c8494d9aa8e8ac83996f6e"}
<!-- TASK_END_RUNTIME_METADATA_END -->
