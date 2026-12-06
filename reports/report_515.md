# Session Report

## 1. Task Info
- Task Number: 515
- Task Title: Verify native Workload Management export and cleanup
- Task Title (KR): 작업 관리의 네이티브 내보내기 및 정리 검증
- Summary: Verify manual ZIP export, numbered-copy selection, and workload cleanup through Workload Management and the shared Hub operation panel.
- Summary (KR): 작업 관리와 Hub 공용 작업 패널에서 수동 ZIP 내보내기, 번호가 붙은 복사본 선택, 작업 정리를 검증한다.

## 2. Work Plan
- Review the prior acceptance evidence and the installed Runner's workload selection requirements. Use a valid disposable workload independent of the prior cancellation flow.
- Observe manual ZIP export, numbered-copy export, and cleanup through the native management window. Correlate Hub row lifetimes with Runner settlement, published archives, and cached inventory.
- Correct only evidenced defects affecting these checks and record the exact limits of any remaining observations.

## 3. Work Summary
- Added the focused `workload-management-settlement` native case. It opens Workload Management against the existing installed Runner and exercises export and cleanup on one disposable Direct workload without launching a separate Runner tab.
- Replaced the fixture's hard-coded May 1, 2026 activity timestamp with current UTC activity. The installed Runner uses limited retention of 30 days, and interactive startup schedules retention against the fixture's persisted activity. The first focused attempt also lost the old fixture between successful exports and cleanup inventory discovery. This evidence supports fixture expiration as the likely explanation for the historical `WORKLOAD_SELECTION_UNAVAILABLE` result. The original deletion was not directly observed.
- Changes are confined to the native probe and fixture. The AgentRunnerHub Project Policy Index was checked, and its information-retrieval leaf did not apply to these test-only changes.

## 4. Validation Evidence
- Passed `npm run test:native:probe -- --case workload-management-settlement --runner-root D:/Codex/agent-workspace` in an isolated Windows Tauri WebView using the installed Runner. Evidence is in `temp/native-probe/7f97c749-ce75-4e0d-aec4-41c3d4300d61/workload-management-settlement/evidence.json`. The owned process exited normally, released its listener, and had no recorded foreground activation.
- Manual Export ZIP and Create Numbered Copy each showed a distinct decision row in the main Hub. Runner history reported success and the exact published archive path for each. Both files had ZIP signatures, the numbered copy used the `-2.zip` suffix, and both rows retired automatically.
- Delete Workload displayed the exact workload path for confirmation and registered its own row in the main Hub. Runner reported primary removal and the workload directory was absent. The row disappeared from cleanup inventory and the previously loaded history inventory without a refresh. The main Hub row retired automatically. Management history retained both export preparations, both successful export settlements, and cleanup. Both ZIPs survived workload cleanup and were removed during fixture teardown.
- The first attempt stopped at cleanup discovery with the expired fixture. The next attempt reached cleanup settlement and inventory removal, then exposed an incorrect test expectation for the management log label. The final run used the existing Delete Workload label.
- Reused the completed WG1 and WG2 evidence recorded in report 512 for Runner-tab export, hidden-window cancellation, tag updates, and terminal geometry. JavaScript syntax, Python syntax, and Git diff checks passed.

## 5. User Verification Message
- The installed Runner passed the remaining native acceptance checks. The main Hub showed the manual export, numbered-copy, and cleanup decisions and cleared each row automatically after settlement.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"515","task_workload_id":"01d8f293745d4a1ca9e1eda23e3a28ac"}
<!-- TASK_END_RUNTIME_METADATA_END -->
