# Session Report

## 1. Task Info
- Task Number: 484
- Task Title: Restore workload status filters and verify warning presentation
- Task Title (KR): 작업 상태 필터 복원 및 경고 표시 검증
- Summary: Restore local candidate eligibility and cleanup reservation filtering alongside workload classification. Check warning scope and clipping in the installed Runner environment.
- Summary (KR): 작업 분류와 함께 후보 자격 및 정리 예약의 로컬 필터를 복원하고, 설치된 Runner 환경에서 경고의 적용 범위와 잘림을 확인합니다.

## 2. Work Plan
- Group filter choices by classification, action eligibility, and cleanup reservation state using rows and observations already available in memory.
- Verify candidate filtering without matching inventory, classification and reservation filtering, and request counts while filtering and searching.
- Use the existing native probe to check Recover-to-Reissue warning carryover and clipping. Change warning presentation only if that observation identifies a defect. Update the workload implementation documentation and record any warning state the installed environment cannot produce.

## 3. Work Summary
- Restored the grouped Status selector using the classification, candidate eligibility, and cleanup reservation values already presented for each row. Search and filtering remain local. Candidate identity, evidence, and delivery continue through the existing action paths.
- Updated the English and Korean catalogs and the workload management implementation specification. Added a read-only native warning case using the installed Runner and existing native probe.
- Applied the AgentRunnerHub Project Policy Index and its Runner Information Retrieval Policy to the local filter derivation.

## 4. Validation Evidence
- The production frontend build and English/Korean catalog checks passed. Eight focused Chromium cases passed, covering eligibility with no loaded inventory for the Issue Run scope, classification alongside eligibility and reservations, queued and running cleanup, request counts, exact candidate delivery, warning scope, and warning layout.
- The Windows `workload-warnings` probe used the normally installed Runner and reached the Workload Management window. The Reissue warning summary and expanded body fit without clipping or horizontal overflow at 1060 × 700 and 667 × 458 WebView pixels, with list space remaining. The observed warning fit without scrolling, so native scrolling of longer evidence remains unverified. The Chromium fixture exercised scrolling through the final entry of a long warning.
- Native Recover-to-Reissue carryover remains unverified. Issue Run Recover discovery settled without a warning, so there was no Recover warning or expansion to carry across. The probe recorded an unverified outcome and the isolated Hub exited normally. No warning presentation defect was observed in the exercised native state.
- Native evidence is in `temp/native-probe/c8942003-6b35-4b90-96a4-52ed76817a5f/workload-warnings/evidence.json`.

## 5. User Verification Message
- Status now offers classification, action eligibility, and cleanup reservation values when the current rows supply them. Native carryover verification needs installed Issue Run Recover discovery to return a warning that can be expanded before switching to Reissue.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"484","task_workload_id":"ade0e98e31c446e2a606fd137c7dd963"}
<!-- TASK_END_RUNTIME_METADATA_END -->
