# Session Report

## 1. Task Info
- Task Number: 398
- Task Title: Move global restart to the Runner menu and sidebar
- Task Title (KR): 전체 재시작을 Runner 메뉴와 사이드바로 이동
- Summary: Start and revalidate a restart batch from the Runner menu. Show progress and individually removable problem details in the shared sidebar.
- Summary (KR): Runner 메뉴에서 재시작을 시작하고 대기 항목을 다시 확인합니다. 공용 사이드바에서 진행 상황과 개별 문제의 상세 내용을 확인하고 목록에서 제거할 수 있습니다.

## 2. Work Plan
- Wire the Runner menu to the existing restart entry point and remove the toolbar controls.
- Implement the restart sidebar registration, persistent summary, and diagnostic dialog in RestartProgress. Scope presentation removals to the captured batch and item position.
- Update affected localization, specifications, and test entry points. Verify batch transitions, diagnostic retention, sidebar registration order, disclosure, themes, and narrow layout with focused checks.

## 3. Work Summary
- Moved global restart into the Runner menu for verified installations, including workspaces with no visible tabs. The menu calls the existing restart command directly and keeps pending-item revalidation available during an active batch.
- Registered Restart through the shared sidebar alongside Account Usage. The progress summary sits outside the disclosure button, and expanded details show only running, pending, and undismissed problem rows.
- Kept the authoritative outcomes in `RunnerRestarts`. Its in-memory batch identity and captured item positions let `RestartProgress` hide individual results and reset that presentation state on a newly accepted batch. Removing a result leaves Runner state, terminal output, and Hub log records intact.
- Added the diagnostic dialog using the shared Hub dialog, removed the toolbar popover and batch dismissal, and updated English and Korean strings, affected specifications, and browser and native probe entry points.

## 4. Validation Evidence
- TypeScript and Vite build passed. All four localization tests and the English/Korean catalog check passed. Both updated native WebDriver modules passed `node --check`.
- Focused Chromium checks exercised menu activation with zero tabs and during an active batch, successful and mixed outcomes, both restoration problem types, and exact removal of same-name results. They verified dialog close and copy, unchanged batch counts and diagnostics after removal, continued visibility during active work, and automatic cleanup after settlement.
- A production Hub flow with simulated native transport verified that dismissing a restart failure preserved the original session, terminal buffer, and Hub log record. Existing restart engine and recovery checks also exercised readiness, admission, replacement, and retention.
- Account Usage, the shared group, and application menu regression checks passed. The final Light and Black checks passed in both registration orders with independent disclosure and bounded scrolling. Inspected the mixed results and log dialog captures and both theme captures, including the 448 × 400 compact layout.
- The navigation-affinity test failed before reaching its restart assertion. An isolated run of the unmodified baseline reproduced the same missing Issue Run row. Zero-tab restart was verified independently. Native process probes were syntax-checked only.

## 5. User Verification Message
- In a verified workspace, use Runner → Restart all Runners. The sidebar summary stays visible when collapsed. For a reported problem, View Log opens the original diagnostic and Remove from list clears that result from the sidebar.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"398","task_workload_id":"1595460a9589405c88123ad95a149f05"}
<!-- TASK_END_RUNTIME_METADATA_END -->
