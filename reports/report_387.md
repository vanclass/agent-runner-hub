# Session Report

## 1. Task Info
- Task Number: 387
- Task Title: Preserve Project Management diagnostics and request attention
- Task Title (KR): 프로젝트 관리 진단 및 요청 알림 보존
- Summary: Preserve actionable Runner diagnostic evidence and surface execution-request failures in the Hub before an operation ID is available.
- Summary (KR): Runner 진단 정보를 보존하고 작업 ID 발급 전 실행 요청 오류를 Hub에 표시합니다.

## 2. Work Plan
- Trace the sanitized Runner diagnostic and request contracts, then update the shared display and copy projection.
- Retain execution-request evidence through the existing observation and Hub attention paths, including diagnostic navigation and exact operation correlation when Runner evidence permits it.
- Update the implementation descriptions and run focused renderer and isolated Windows validation.

## 3. Work Summary
- Expanded the allowlist for sanitized Runner diagnostics and used the same projection for expanded details and clipboard text.
- Extended Project Operation Observation to retain explicit registration execution and Settings Apply or publication retry failures before operation admission is known. Proven-unsent requests use explicit native transport evidence. Later exact Runner evidence can retire an uncertain request notice and deliver the authoritative result.
- Routed request notices through the existing Hub attention, notification and log infrastructure. A selected notice focuses the associated diagnostic and selects its draft when available.
- Updated the Project Management and Hub Log implementation descriptions. The AgentRunnerHub Project policy index and its Runner Information Retrieval Policy guided reuse of the existing connection and observation paths.

## 4. Validation Evidence
- The production frontend build and final TypeScript check passed. The focused Project Management renderer suite passed all 10 cases, and the exact Hub notification test passed. Coverage includes display and copy of sanitized Windows Runner exception evidence, request rejection, proven-unsent delivery, pre-ID connection loss, exact notification selection, and later correlation without replay or duplicate delivery.
- The Windows diagnostic fixture was captured from RunnerError.to_payload with management-transport redaction. Encoding and line-ending checks passed for the edited tracked files.
- The isolated Windows `project-management-diagnostic` probe passed in focus-required mode. The hidden management window received Runner's `PROJECT_MANAGEMENT_ACTION_UNAVAILABLE` rejection. The main Hub showed the error, the native notification focused the corresponding draft diagnostic, no operation was admitted, and Hub Log retained one request record. The owned process exited normally and the listener and fixture resources were released.
- The first probe recorded the expected notification behavior but failed the background harness's prohibition on foreground activation. The focus-required rerun exercised the same behavior with the appropriate presentation contract. Windows native evidence covers the rejection and selection path. Connection loss, proven-unsent delivery and later correlation were exercised through the controlled renderer bridge.

## 5. User Verification Message
- The focused renderer and isolated Windows checks verified the requested diagnostic and attention paths. The Windows evidence is in `temp/native-probe/a9652fcd-3abb-4c0e-8219-87ba1c114177/project-management-diagnostic/evidence.json`.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"387","task_workload_id":"40d1e8438e3c4854961639268da42019"}
<!-- TASK_END_RUNTIME_METADATA_END -->
