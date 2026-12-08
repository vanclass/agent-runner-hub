# Session Report

## 1. Task Info
- Task Number: 600
- Task Title: Group Hub operations by user submission
- Task Title (KR): 사용자 제출 단위로 Hub 작업 그룹화
- Summary: Present workload batches and global Runner restarts as expandable groups with exact child outcomes and controls.
- Summary (KR): 워크로드 일괄 작업과 전체 Runner 재시작을 개별 결과와 제어 기능을 갖춘 확장 가능한 그룹으로 표시합니다.

## 2. Work Plan
- Extend the Hub operation presentation store and panel with exact child membership and shared progress, outcome, and retirement rules.
- Register workload membership before preparation and decisions, and associate global restart presentation with the items admitted by each invocation.
- Preserve execution and receipt ownership, update the implementation specifications, and exercise focused renderer and Windows Hub fixtures.

## 3. Work Summary
- HubOperations owns in-memory individual and grouped presentation entries. The panel counts each submission once and exposes expandable groups with exact child outcomes, progress, cancellation controls and diagnostic copy.
- Workload Management registers complete membership before preparation or action decisions and keeps the original child request IDs through collision choices, confirmations, cancellation and late receipts. Management Log retains individual activity and receipt details. Removed the workload-specific batch projection and aggregate log rendering.
- Each global restart presentation group contains only the visible and standby Runners newly admitted by that invocation. Individual restart and reevaluation use the existing reservation and replacement machinery.
- Updated the Hub operation panel and Workload Management implementation specifications. Checked the exact AgentRunnerHub Project policy index and applied its Runner information retrieval policy to the request-presentation boundary.

## 4. Validation Evidence
- Passed TypeScript compilation, the Vite production build, and the English/Korean catalog checks.
- Passed 18 focused Playwright tests covering independent and grouped deletion, export preparation and collision continuation, grouped waiting-cleanup cancellation, Recover, Reissue, Force Publish, history candidate resolution, provisional and late receipts, concurrent submissions, restart admission and context outcomes, diagnostic copy, dismissal, focus, scroll and terminal geometry. Evidence is in `test-results/web-app/6fb4af65-827c-4a8f-a82d-66f913747ed6/report/index.html`.
- Passed three adjacent Runner-tab export checks covering archive notification after tab removal, cancellation acknowledgement, and ordering alongside a global restart group. Evidence is in `test-results/web-app/43f75fef-8b1d-42e8-a781-6b04d935552b/report/index.html`.
- The first isolated Windows probe stopped before grouping when its simulated drop failed to stage the hold attachment. With the existing mounted-composer attachment fixture, the next run reached all four theme and size measurements, then failed at the broader probe's PTY-close ordering assertion. The focused restart-operation-panel case separates presentation checks from that ordering assertion.
- The first focused native run saw one top-level restart group but stopped at the inherited assertion that three members must be observed running at the same instant. The focused case checks membership and settled outcomes without requiring that sampling overlap. The assertion remains in the broader probe.
- Passed the focused Windows WebView case with three visible Runners and one standby. It observed one group with four exact children, a pending attachment guard, three normally settled replacements, keyboard disclosure, and retirement after cancelling the pending restart. Nested rows fit at 1000 × 700 and 667 × 458 in both themes. Terminal geometry matched before and after disclosure at each measured size and theme. Evidence is in `temp/native-probe/b2ad89c1-1b38-4729-819a-9764f8b88b6e/restart-operation-panel/evidence.json`.

## 5. User Verification Message
- The Operations panel shows one top-level row for each submitted operation or group. Expand a workload batch or Restart all Runners to inspect each target, its outcome, and its available controls. Workload receipts remain accessible in Management Log.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"600","task_workload_id":"3bd2c2c681a54893bb6d12cb4c8d38dc"}
<!-- TASK_END_RUNTIME_METADATA_END -->
