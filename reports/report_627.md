# Session Report

## 1. Task Info
- Task Number: 627
- Task Title: Verify native directory history in Project Information
- Task Title (KR): 프로젝트 정보의 네이티브 디렉터리 입력 기록 검증
- Summary: Compare Project Name suggestions before and after the Task 624 autofill correction using isolated persistent Windows WebView2 history.
- Summary (KR): 격리된 Windows WebView2 프로필에 입력 기록을 저장해 작업 624 수정 전후의 프로젝트 이름 입력 제안을 비교한다.

## 2. Work Plan
- Reuse the Task 624 findings and the focused Windows registration fixture. Trace the effective WebView2 setting for Project Information.
- Attempt to accumulate representative directory history through ordinary interactions on the affected revision, then check Project Name with matching prefixes on both revisions.
- Verify entry, replacement, and clearing. Record the observed suggestions and any evidence limit, and change production code only if testing demonstrates a remaining defect.

## 3. Work Summary
- Reused the Task 624 correction and registration fixture. Built the affected revision `11e5b694` and the corrected revision `8248b0e1` and ran both with the same isolated persistent Windows WebView2 profile. The task made no production changes and used no existing user profile.
- Submitted `history-627-artifacts` through Project Folder in the affected form. WebView2 persisted it under the folder field's identifier. The return-to-form step timed out, so the test supplemented that genuine row with synthetic directory histories under both field identifiers to represent cross-field history.
- Recovered the disposable Runner setup using snapshot `cf0223d45` after the current snapshot failed on a duplicate English localization key. Used process-local Git long-path support for the deeply nested fixture.

## 4. Validation Evidence
- **Reproduced before the correction.** In the foreground Project Name field on Windows WebView2 158.0.4370.61, typed `history-627-` and pressed Down. The native popup showed `history-627-artifacts` and `history-627-builds`. The first value was also the value entered and saved through Project Folder. The Project Name rows were deliberately seeded, so this check demonstrates the reported symptom under representative stored history. The original user's history generation sequence was outside the test fixture.
- **Verified after the correction.** With the same profile and seven history rows, the same prefix and Down gesture left Project Name at `history-627-` with no visible suggestion popup. Physical keyboard input replaced the value with `replacement-project` and cleared it. Both foreground fixtures exited normally, released their WebDriver listeners, and confirmed desktop input release.
- **Native setting.** The isolated WebView2 profile recorded `autofill.profile_enabled=true` after the affected foreground run and `false` after the corrected foreground run. All seven test history rows remained present. The Project Management window uses the shared builder, which forwards `general_autofill_enabled(false)` via Tauri and Wry to the WebView2 settings interface. The affected form inherited HTML autocomplete on, and the corrected form returned off.
- The background comparison on both revisions also passed entry, replacement, and clearing. Its synthetic key events did not exercise the native popup, so the foreground captures establish the popup result. Retained foreground captures are `temp/input-history-627/physical-before-popup.png` and `temp/input-history-627/physical-after-popup.png`.

## 5. User Verification Message
- The Windows foreground comparison confirmed that Task 624 suppresses the historical directory suggestions in Project Name under the tested history conditions. No additional verification is needed for those conditions.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"627","task_workload_id":"b350d7f1d5894f31bb1e0bea0e508ec7"}
<!-- TASK_END_RUNTIME_METADATA_END -->
