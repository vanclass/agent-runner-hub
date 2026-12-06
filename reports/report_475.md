# Session Report

## 1. Task Info
- Task Number: 475
- Task Title: Hub close behavior and transient tray icon
- Task Title (KR): 허브 닫기 동작 및 임시 인스턴스 트레이 아이콘
- Summary: Add a Windows Hub close preference and distinguish transient instances in the notification area.
- Summary (KR): Windows 허브에서 닫기 버튼 동작을 선택하고 트레이에서 임시 인스턴스를 구분합니다.

## 2. Work Plan
- Extend version 1 preference validation and the bilingual Settings choice. Configure the native close handler through the existing tray command and reuse the established exit and hide flows. Compose the transient tray image from the original RGBA pixels when the tray is created. Update the affected tests and specifications, then record fixture and Windows native evidence separately.

## 3. Work Summary
- Added the optional version 1 close preference and the English and Korean Windows Settings choice. Legacy records resolve to Exit Hub without a startup write.
- Routed Windows X through the existing Exit or hide path based on the current choice. Both exit sources share confirmation, workspace persistence and shutdown.
- Used the original image for Persistent Mode and composed the transient white dot once per tray creation. The application icon files and configuration were preserved.
- Extended browser, Rust and process-isolated Windows probe coverage and updated the affected implementation specifications.

## 4. Validation Evidence
- The production frontend build and English and Korean catalog checks passed. All 57 preference tests and all 10 tests in the focused browser batch passed. The browser batch exercised close confirmation, cancellation, draft and session retention, and explicit Exit in tray mode using simulated native events.
- The focused Windows Rust test passed. It verified the unchanged input, identical dimensions, and exact opaque-white circular pixel difference. The 20 native probe lifecycle fixture tests passed.
- The process-isolated Windows `instance-storage` probe passed on rerun. The real native close request exited the default instance without forced teardown. Send to Tray hid the same native window and preserved its process and Runner session. The persistent instance restored its saved close choice on restart and the concurrent transient instance retained its separate identity. Evidence is in `temp/native-probe/315265a7-4296-41f8-b9e5-3ea3f5444a52/instance-storage/evidence.json`.
- The first native run passed both close assertions and exposed a stale account-usage restoration expectation. The probe now verifies that startup discards the legacy record, matching the existing storage behavior.
- The actual Windows notification-area images and tray icon Open and Exit interactions remain unverified. The supported probe observes owned Hub processes and WebViews, and the available desktop tools provide no authorized capture of the notification-area pixels or interaction with those Explorer-owned tray items.

## 5. User Verification Message
- In the Windows Hub, Settings → Close Button Behavior offers Exit Hub and Send to Tray in English and Korean. Changes apply immediately. Exit Hub is the default, and the tray menu's Exit action follows the same confirmation and shutdown flow for either choice.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"475","task_workload_id":"988daf04173d4103aeb6fdcb42a51ece"}
<!-- TASK_END_RUNTIME_METADATA_END -->
